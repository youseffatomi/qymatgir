import { app } from './app';
import { config } from './config';
import { log, logError } from './logger';

// On cPanel/Passenger the platform may set PORT; we honor it.
const port = Number(process.env.PORT) || config.port;
const host = config.host;

/**
 * The sync runs in the background of the same process. To keep an uncaught error
 * from killing the process and leaving a half-finished sync, we catch both events and log them.
 */
process.on('unhandledRejection', (reason) => {
  logError('unhandled rejection', reason);
});

process.on('uncaughtException', (error) => {
  logError('uncaught exception', error);
});

app.listen(port, host, () => {
  log(`Qeymat Begir node service listening on http://${host}:${port}`);
});
