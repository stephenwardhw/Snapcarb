const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const envPath = path.resolve(__dirname, '.env');
let fileEnv = {};
if (fs.existsSync(envPath)) {
  fileEnv = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
  dotenv.config({ path: envPath, override: true });
}

const pkg = require('./package.json');
const envPort = fileEnv.PORT ? Number(fileEnv.PORT) : undefined;

module.exports = {
  apps: [
    {
      name: fileEnv.PM2_APP_NAME || process.env.PM2_APP_NAME || 'snapcarb',
      version: pkg.version || '1.0.0',
      cwd: __dirname,
      script: './node_modules/.bin/tsx',
      args: 'server.ts',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      out_file: './logs/pm2-out.log',
      error_file: './logs/pm2-error.log',
      env: {
        NODE_ENV: 'development',
        ...(envPort ? { PORT: envPort } : {}),
      },
      env_production: {
        NODE_ENV: 'production',
        ...(envPort ? { PORT: envPort } : {}),
      },
    },
  ],
};
