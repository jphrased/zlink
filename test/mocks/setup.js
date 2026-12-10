// Silence Node's "SQLite is experimental" warning in test output.
const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => { if (String(w).includes('SQLite')) return; return emit.call(process, w, ...rest); };
