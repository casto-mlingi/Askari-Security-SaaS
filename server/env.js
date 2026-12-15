import fs from 'fs';
import dotenv from 'dotenv';
dotenv.config({ quiet: true });
if (fs.existsSync('.env.local')) dotenv.config({ path: '.env.local', quiet: true });
