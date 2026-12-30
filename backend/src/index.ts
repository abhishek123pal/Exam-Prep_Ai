import 'dotenv/config';
import { createApp } from './app';

const port = Number(process.env.PORT || 5000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
createApp().listen(port, () => console.log('Backend listening on port ' + port));
