import 'server-only';
import { admin, checked } from './db';
import { removeObject } from './storage';

type Job = { id: string; storage_key: string; attempts: number };

export async function sweep() {
  const db = admin();
  checked(await db.rpc('prepare_deletions'));
  const jobs: Job[] = checked(await db.rpc('take_deletions', { p_limit: 24 })) ?? [];
  let verified = 0;
  let retry = 0;
  for (let offset = 0; offset < jobs.length; offset += 8) {
    await Promise.all(jobs.slice(offset, offset + 8).map(async (job) => {
      let success = false;
      try {
        await removeObject(job.storage_key);
        success = true;
      } catch {
        // Keep the job so Postgres can retry after backoff.
      }
      checked(await db.rpc('finish_deletion', {
        p_job: job.id, p_attempt: job.attempts, p_success: success
      }));
      if (success) verified++;
      else retry++;
    }));
  }
  checked(await db.rpc('finalize_retention'));
  const result = { claimed: jobs.length, verified, retry };
  console.info(JSON.stringify({ event: 'printbridge_sweep', ...result }));
  return result;
}
