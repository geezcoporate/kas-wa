import 'dotenv/config';

export default {
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'sqlite' as const,
  dbCredentials: {
    url: process.env.DATABASE_PATH || './data/kaswa.db',
  },
};
