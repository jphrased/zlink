//! Read-only Mode 01 polling over a Windows USB or Bluetooth SPP port.
use serde_json::Value;

#[tauri::command]
pub async fn obd_frame(port: String) -> Result<Value, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || serial::frame(port))
        .await
        .map_err(|e| e.to_string())?;

    #[cfg(not(windows))]
    Err(format!("Windows COM port required: {port}"))
}

#[cfg(windows)]
mod serial {
    use serde_json::{json, Value};
    use std::fs::{File, OpenOptions};
    use std::io::{self, Read, Write};
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Devices::Communication::*;

    static LINK: Mutex<Option<(String, File)>> = Mutex::new(None);

    fn open(port: &str) -> io::Result<File> {
        let mut file = OpenOptions::new().read(true).write(true).share_mode(0)
            .open(format!(r"\\.\{port}"))?;
        let handle = file.as_raw_handle();
        let mut config = DCB { DCBlength: std::mem::size_of::<DCB>() as u32, ..Default::default() };
        let timeouts = COMMTIMEOUTS {
            ReadIntervalTimeout: 5,
            ReadTotalTimeoutConstant: 250,
            WriteTotalTimeoutConstant: 500,
            ..Default::default()
        };
        // The File owns the handle throughout these synchronous Win32 calls.
        unsafe {
            if BuildCommDCBA(b"baud=115200 parity=n data=8 stop=1\0".as_ptr(), &mut config) == 0
                || SetCommState(handle, &config) == 0
                || SetCommTimeouts(handle, &timeouts) == 0
            {
                return Err(io::Error::last_os_error());
            }
        }
        for command in ["ATE0", "ATL0", "ATH0", "ATS0", "ATSP0"] {
            query(&mut file, command)?;
        }
        Ok(file)
    }

    fn query(file: &mut File, command: &str) -> io::Result<String> {
        file.write_all(format!("{command}\r").as_bytes())?;
        let start = Instant::now();
        let mut bytes = Vec::new();
        let mut buf = [0; 128];
        while start.elapsed() < Duration::from_secs(6) && bytes.len() < 4096 {
            let n = file.read(&mut buf)?;
            bytes.extend_from_slice(&buf[..n]);
            if bytes.contains(&b'>') {
                return Ok(String::from_utf8_lossy(&bytes).replace(' ', ""));
            }
        }
        Err(io::Error::new(io::ErrorKind::TimedOut, "No ELM327 prompt"))
    }

    fn pid(file: &mut File, id: &str, digits: usize) -> io::Result<Option<f64>> {
        let reply = query(file, &format!("01{id}"))?;
        Ok(reply.split(['\r', '\n']).find_map(|line| {
            let hex = line.strip_prefix(&format!("41{id}"))?.get(..digits)?;
            u16::from_str_radix(hex, 16).ok().map(f64::from)
        }))
    }

    fn poll(file: &mut File) -> io::Result<Value> {
        let rpm = pid(file, "0C", 4)?.map(|n| n / 4.0);
        let mph = pid(file, "0D", 2)?.map(|n| n / 1.609344);
        let throttle = pid(file, "11", 2)?.map(|n| n / 2.55);
        let coolant = pid(file, "05", 2)?.map(|n| (n - 40.0) * 1.8 + 32.0);
        let map = pid(file, "0B", 2)?;
        let baro = pid(file, "33", 2)?;
        let boost = map.zip(baro).map(|(m,b)| (m - b) / 6.894757);
        Ok(json!({"rpm":rpm, "speedMph":mph, "throttle":throttle,
                  "coolantTemp":coolant, "boostPsi":boost}))
    }

    pub fn frame(port: String) -> Result<Value, String> {
        let mut link = LINK.lock().map_err(|_| "Serial reader unavailable")?;
        if port.is_empty() {
            *link = None;
            return Ok(Value::Null);
        }
        let number = port.strip_prefix("COM").and_then(|s| s.parse::<u16>().ok());
        if !number.is_some_and(|n| n > 0 && port == format!("COM{n}")) {
            return Err("Enter a Windows port such as COM3".into());
        }
        if link.as_ref().map(|(name, _)| name) != Some(&port) {
            *link = None;
            let file = open(&port).map_err(|e| e.to_string())?;
            *link = Some((port, file));
        }
        let result = poll(&mut link.as_mut().unwrap().1);
        if result.is_err() {
            *link = None;
        }
        result.map_err(|e| e.to_string())
    }
}
