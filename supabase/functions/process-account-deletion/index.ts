import { handleAccountDeletion } from './worker.ts';

Deno.serve(request => handleAccountDeletion(request, {
  SUPABASE_URL: Deno.env.get('SUPABASE_URL'),
  SUPABASE_ANON_KEY: Deno.env.get('SUPABASE_ANON_KEY'),
  SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
  ACCOUNT_DELETION_WORKER_SECRET: Deno.env.get('ACCOUNT_DELETION_WORKER_SECRET'),
}));
