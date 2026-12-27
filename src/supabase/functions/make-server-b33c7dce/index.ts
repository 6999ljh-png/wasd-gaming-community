// Supabase routes the function by directory name. Keep the public URL stable.
import app from '../server/index.tsx';
Deno.serve(app.fetch);
