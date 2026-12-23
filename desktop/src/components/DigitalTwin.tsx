import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { viewerPacket } from '@core/viewer';

type Packet = ReturnType<typeof viewerPacket>;
type Viewer = Window & { updateZLinkTelemetry?: (packet: Packet) => void };

/**
 * The offline viewer (shared/viewer with the shared/showroom studio) embedded with ?embed=1. Packets go through
 * window.updateZLinkTelemetry at most ~30 times a second (scrubbing can seek far faster than that); the
 * last packet always lands (trailing send), and it is re-sent as soon as the viewer reports ready, so a freshly
 * loaded viewer or a newly selected trip shows the cursor's state at once.
 *
 * Demo Pull: the viewer's own simulated pull (its #btn-demo). While it runs no packets are sent (a packet
 * ends the viewer's demo); `demo={false}` resends the cursor packet, which returns the viewer to the trip.
 */
const MIN_GAP_MS = 33;
export function DigitalTwin({ packet, demo = false, onDemo }: { packet: Packet; demo?: boolean; onDemo?: (on: boolean) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef(packet);
  latest.current = packet;
  const lastSent = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const demoRef = useRef(demo);
  demoRef.current = demo;
  const viewer = () => frame.current?.contentWindow as Viewer | null;
  const sendNow = () => {
    if (demoRef.current) return;
    const fn = viewer()?.updateZLinkTelemetry;
    if (!fn) return false;
    lastSent.current = performance.now();
    fn(latest.current);
    return true;
  };
  const send = () => {
    const wait = MIN_GAP_MS - (performance.now() - lastSent.current);
    if (wait <= 0) { if (timer.current) { clearTimeout(timer.current); timer.current = null; } sendNow(); return; }
    if (!timer.current) timer.current = setTimeout(() => { timer.current = null; sendNow(); }, wait);
  };
  const serialized = JSON.stringify(packet);
  useEffect(() => { send(); }, [serialized]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  // Demo Pull: drive the viewer's own button; leaving demo resends the cursor packet (which ends the demo there)
  useEffect(() => {
    const btn = frame.current?.contentDocument?.getElementById('btn-demo') as HTMLButtonElement | null;
    const on = !!btn?.classList.contains('active');
    if (demo && !on) btn?.click();
    if (!demo) { lastSent.current = 0; sendNow(); }
  }, [demo]); // eslint-disable-line react-hooks/exhaustive-deps

  const onLoad = () => {
    // the module script normally defines updateZLinkTelemetry before load; poll briefly in case it is late
    let tries = 0;
    const attempt = () => { if (sendNow() === false && tries++ < 50) setTimeout(attempt, 100); };
    attempt();
    // mirror the viewer's own Demo Pull button (it can be pressed inside the 3D pane too)
    const doc = frame.current?.contentDocument;
    const btn = doc?.getElementById('btn-demo');
    if (btn && onDemo) new MutationObserver(() => onDemo(btn.classList.contains('active'))).observe(btn, { attributes: true, attributeFilter: ['class'] });
  };
  return <iframe title="3D Digital Twin" ref={frame} onLoad={onLoad}
    style={{ flex: 1, minHeight: 0, border: 0, width: '100%', height: '100%' }}
    src="./viewer/zlink-viewer.html?embed=1" />;
}

export function LiveTwin() {
  const [port, setPort] = useState('COM3');
  const [active, setActive] = useState(false);
  const [message, setMessage] = useState('');
  const [packet, setPacket] = useState(() => viewerPacket());
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    async function poll() {
      setMessage('Connecting…');
      try {
        while (!stopped) {
          const data = await invoke<Partial<Packet>>('obd_frame', { port });
          if (stopped) return;
          setPacket({ ...viewerPacket(), ...data });
          setMessage(data.rpm == null && data.speedMph == null ? 'Waiting for ECU' : 'Live OBD2');
        }
      } catch (error) {
        if (!stopped) { setPacket(viewerPacket()); setMessage(String(error)); setActive(false); }
      }
    }
    void poll();
    return () => {
      stopped = true;
      void invoke('obd_frame', { port: '' }).catch(() => {});
    };
  }, [active, port]);
  return <section style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
    <div className="stagebar">
      <label>USB / paired Bluetooth <input value={port} disabled={active} size={8}
        onChange={e => setPort(e.target.value.toUpperCase())} /></label>
      <button onClick={() => { setMessage(''); setPacket(viewerPacket()); setActive(!active); }}>
        {active ? 'Disconnect' : 'Connect'}
      </button>
      <span role="status">{message}</span>
    </div>
    <DigitalTwin packet={packet} />
  </section>;
}
