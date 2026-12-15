import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { viewerPacket } from '@core/viewer';

type Packet = ReturnType<typeof viewerPacket>;
type Viewer = Window & { updateZLinkTelemetry?: (packet: Packet) => void };

export function DigitalTwin({ packet }: { packet: Packet }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const send = () => (frame.current?.contentWindow as Viewer | null)?.updateZLinkTelemetry?.(packet);
  // Paused replay must leave the viewer's manual camera and demo controls alone.
  const serialized = JSON.stringify(packet);
  useEffect(() => { send(); }, [serialized]);
  return <iframe title="3D Digital Twin" ref={frame} onLoad={send}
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
