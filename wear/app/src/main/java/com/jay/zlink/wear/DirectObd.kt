package com.jay.zlink.wear

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import java.util.UUID

/**
 * EXPERIMENTAL: the watch talks to a Bluetooth LE ELM327-style OBD-II dongle by itself
 * (Vgate iCar Pro BLE, Veepeak BLE, vLinker MC+ in BLE mode, generic "OBDII" BLE sticks).
 * Classic-Bluetooth adapters (OBDLink MX+, most cheap blue ELM327s) can't be reached from a
 * watch. Only one device can hold the adapter at a time, so the phone must not be connected to it.
 *
 * Polls 010C (rpm) and 010D (speed) back to back (~4–8 Hz depending on the adapter), the gas pedal (0149) every second
 * round and coolant (0105) every 40th, for the shift points. A PID the car doesn't answer is dropped after 3 tries.
 */
@SuppressLint("MissingPermission")
class DirectObd(private val context: Context, private val onData: (rpm: Double?, kph: Double?) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val bt = (context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter
    private var gatt: BluetoothGatt? = null
    private var tx: BluetoothGattCharacteristic? = null
    private val buf = StringBuilder()
    private var queue = ArrayDeque<String>()
    private var waiting = false
    private var scanning = false
    private var stopped = true
    private var rpm: Double? = null
    private var kph: Double? = null
    private var pedal: Double? = null
    private var coolC: Double? = null
    private var round = 0
    /** optional PIDs: the last one asked, and how many times in a row each went unanswered */
    private var asked: String? = null
    private val misses = HashMap<String, Int>()
    private var lastReply = 0L

    fun start() {
        stopped = false
        if (!allowed(context)) { status("Bluetooth permission needed"); return }
        if (bt == null || !bt.isEnabled) { status("Watch Bluetooth is off"); return }
        scan()
        main.postDelayed(watchdog, 5000)
    }

    fun stop() {
        stopped = true
        main.removeCallbacksAndMessages(null)
        stopScan()
        try { gatt?.disconnect(); gatt?.close() } catch (_: Exception) {}
        gatt = null; tx = null
        status(null)
    }

    private fun status(s: String?) { LiveState.obdStatus.value = s }

    // ---- scan: by name, or by the usual ELM327 BLE service UUIDs ----
    private val scanCb = object : ScanCallback() {
        override fun onScanResult(type: Int, r: ScanResult) {
            val name = (r.scanRecord?.deviceName ?: r.device.name ?: "").uppercase()
            val uuids = r.scanRecord?.serviceUuids?.map { it.uuid } ?: emptyList()
            val looksObd = NAMES.any { name.contains(it) } || uuids.any { it == SVC_FFF0 || it == SVC_FFE0 || it == SVC_18F0 }
            if (looksObd) { stopScan(); connect(r.device, name) }
        }
        override fun onScanFailed(errorCode: Int) { status("Scan failed ($errorCode)") }
    }

    private fun scan() {
        if (stopped || scanning) return
        val s = bt?.bluetoothLeScanner ?: run { status("No BLE scanner"); return }
        status("Looking for a BLE OBD-II adapter…")
        scanning = true
        try { s.startScan(scanCb) } catch (_: Exception) { scanning = false; status("Scan not allowed") }
        main.postDelayed({ if (scanning) { stopScan(); status("No BLE adapter found (Classic adapters like the OBDLink MX+ can't reach the watch)"); main.postDelayed({ scan() }, 20_000) } }, 15_000)
    }

    private fun stopScan() {
        if (!scanning) return
        scanning = false
        try { bt?.bluetoothLeScanner?.stopScan(scanCb) } catch (_: Exception) {}
    }

    private fun connect(d: BluetoothDevice, name: String) {
        status("Connecting to ${name.ifEmpty { d.address }}…")
        gatt = if (Build.VERSION.SDK_INT >= 23) d.connectGatt(context, false, cb, BluetoothDevice.TRANSPORT_LE) else d.connectGatt(context, false, cb)
    }

    private val cb = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, st: Int, state: Int) {
            if (state == BluetoothProfile.STATE_CONNECTED) g.discoverServices()
            else main.post { reconnectLater("Adapter disconnected") }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, st: Int) {
            // pick a notify characteristic and a write characteristic (fff1/fff2, ffe1, 18f0 variants, or any pair)
            val chars = g.services.flatMap { it.characteristics }
            val pref = listOf(SVC_FFF0, SVC_FFE0, SVC_18F0)
            val svc = pref.firstNotNullOfOrNull { g.getService(it) }
            val pool = svc?.characteristics ?: chars
            val rx = pool.firstOrNull { it.properties and (BluetoothGattCharacteristic.PROPERTY_NOTIFY or BluetoothGattCharacteristic.PROPERTY_INDICATE) != 0 }
            val w = pool.firstOrNull { it.properties and (BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0 }
            if (rx == null || w == null) { main.post { reconnectLater("Not an OBD adapter") }; return }
            tx = w
            g.setCharacteristicNotification(rx, true)
            rx.getDescriptor(CCCD)?.let { d ->
                val v = if (rx.properties and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0) BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE else BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
                if (Build.VERSION.SDK_INT >= 33) g.writeDescriptor(d, v) else legacyWriteDescriptor(g, d, v)
            }
            main.postDelayed({ init() }, 400)
        }

        @Deprecated("Deprecated in Java")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
            onBytes(c.value ?: return)
        }

        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) = onBytes(value)
    }

    private fun onBytes(b: ByteArray) {
        val s = String(b, Charsets.US_ASCII)
        main.post {
            buf.append(s)
            val i = buf.indexOf(">")
            if (i >= 0) {
                val reply = buf.substring(0, i)
                buf.delete(0, i + 1)
                lastReply = System.currentTimeMillis()
                handle(reply)
                waiting = false
                next()
            }
        }
    }

    private fun init() {
        status("Initialising adapter…")
        pedal = null; coolC = null; round = 0; misses.clear()
        DirectShiftLight.reset()
        queue = ArrayDeque(listOf("ATZ", "ATE0", "ATL0", "ATS0", "ATH0", "ATSP0", "0100"))
        next()
    }

    private fun next() {
        if (stopped || waiting) return
        if (queue.isEmpty()) {
            queue.addAll(listOf("010C", "010D"))
            if (round % 2 == 0) optional("0149")
            if (round % 40 == 0) optional("0105")
            round++
        }
        val cmd = queue.removeFirst()
        if (cmd == "0149" || cmd == "0105") { asked = cmd; misses[cmd] = (misses[cmd] ?: 0) + 1 } else asked = null
        write("$cmd\r")
        waiting = true
        val sentAt = System.currentTimeMillis()
        // a dropped prompt shouldn't stall the loop
        main.postDelayed({ if (waiting && lastReply < sentAt) { waiting = false; next() } }, if (cmd == "ATZ") 2500 else 1200)
    }

    private fun optional(cmd: String) { if ((misses[cmd] ?: 0) < 3) queue.addLast(cmd) else if (cmd == "0149") pedal = null else coolC = null }

    private fun write(s: String) {
        val g = gatt ?: return
        val c = tx ?: return
        val bytes = s.toByteArray(Charsets.US_ASCII)
        val type = if (c.properties and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE != 0) BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE else BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
        try {
            if (Build.VERSION.SDK_INT >= 33) g.writeCharacteristic(c, bytes, type)
            else legacyWrite(g, c, bytes, type)
        } catch (_: Exception) {}
    }

    @Suppress("DEPRECATION")
    private fun legacyWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, bytes: ByteArray, type: Int) {
        c.writeType = type; c.value = bytes; g.writeCharacteristic(c)
    }

    @Suppress("DEPRECATION")
    private fun legacyWriteDescriptor(g: BluetoothGatt, d: BluetoothGattDescriptor, v: ByteArray) {
        d.value = v; g.writeDescriptor(d)
    }

    private fun byteAfter(hex: String, head: String): Int? = hex.substringAfter(head).take(2).takeIf { it.length == 2 }?.toInt(16)

    private fun handle(raw: String) {
        val hex = raw.uppercase().replace(Regex("[^0-9A-F]"), "")
        when {
            hex.contains("410C") -> {
                val p = hex.substring(hex.indexOf("410C") + 4)
                if (p.length >= 4) rpm = (p.substring(0, 2).toInt(16) * 256 + p.substring(2, 4).toInt(16)) / 4.0
                status("Direct OBD live")
            }
            hex.contains("410D") -> {
                val p = hex.substring(hex.indexOf("410D") + 4)
                if (p.length >= 2) kph = p.substring(0, 2).toInt(16).toDouble()
                LiveState.obdAt.value = System.currentTimeMillis()
                LiveState.obdFrame.value = rpm to kph
                DirectShiftLight.feed(context, rpm, kph, pedal, coolC)
                onData(rpm, kph)
            }
            asked == "0149" && hex.contains("4149") -> byteAfter(hex, "4149")?.let { pedal = it * 100 / 255.0; misses["0149"] = 0 }
            asked == "0105" && hex.contains("4105") -> byteAfter(hex, "4105")?.let { coolC = it - 40.0; misses["0105"] = 0 }
            asked != null -> Unit
            raw.contains("UNABLE") || raw.contains("NO DATA") && queue.isEmpty() -> status("Adapter connected, car not answering (ignition on?)")
        }
    }

    private val watchdog: Runnable = object : Runnable {
        override fun run() {
            if (stopped) return
            if (gatt != null && tx != null && System.currentTimeMillis() - lastReply > 10_000) reconnectLater("Adapter stopped answering")
            main.postDelayed(this, 5000)
        }
    }

    private fun reconnectLater(why: String) {
        if (stopped) return
        status("$why, retrying…")
        try { gatt?.close() } catch (_: Exception) {}
        gatt = null; tx = null; waiting = false; buf.clear()
        main.postDelayed({ scan() }, 5000)
    }

    companion object {
        private val SVC_FFF0: UUID = UUID.fromString("0000fff0-0000-1000-8000-00805f9b34fb")
        private val SVC_FFE0: UUID = UUID.fromString("0000ffe0-0000-1000-8000-00805f9b34fb")
        private val SVC_18F0: UUID = UUID.fromString("000018f0-0000-1000-8000-00805f9b34fb")
        private val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        private val NAMES = listOf("OBD", "VEEPEAK", "VLINK", "VGATE", "ICAR", "ELM", "KONNWEI", "V-LINK", "ANCEL")

        val PERMS: Array<String> = if (Build.VERSION.SDK_INT >= 31) arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
            else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)

        fun allowed(c: Context) = PERMS.all { ContextCompat.checkSelfPermission(c, it) == PackageManager.PERMISSION_GRANTED }
    }
}
