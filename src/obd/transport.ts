/** A byte pipe to an ELM327-compatible adapter (BLE, or the built-in simulator). */
export interface Transport {
  readonly name: string;
  write(text: string): Promise<void>;
  onData(cb: (text: string) => void): void;
  close(): Promise<void>;
}
