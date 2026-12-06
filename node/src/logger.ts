export function log(message: string, context?: unknown): void {
  const time = new Date().toISOString();
  if (context === undefined) {
    console.log(`[${time}] ${message}`);
    return;
  }
  console.log(`[${time}] ${message}`, context);
}

export function logError(message: string, context?: unknown): void {
  const time = new Date().toISOString();
  if (context === undefined) {
    console.error(`[${time}] ERROR ${message}`);
    return;
  }
  console.error(`[${time}] ERROR ${message}`, context);
}