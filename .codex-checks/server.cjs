require('../server/node_modules/dotenv').config({path:'server/.env'});
process.env.DATABASE_URL='mongodb://127.0.0.1:27017/codie_module2_sync_check';process.env.PORT='5002';process.env.RUN_BACKGROUND_JOBS='false';require('../server/node_modules/tsx/dist/cjs/index.cjs');require('../server/src/server.ts');


