import { useEffect, useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { supabase, supabaseEnabled } from '../../lib/supabase';

/*
 * A yellow bar across the top when the admin is connected to the TEST copy of the database
 * (supabase/staging/after-restore.sql marks it with app_settings 'environment' = staging),
 * so nobody mistakes it for the live system — or the live system for it.
 */
export default function TestCopyBar() {
  const [test, setTest] = useState(false);
  useEffect(() => {
    if (!supabaseEnabled) return;
    void Promise.resolve(supabase.from('app_settings').select('value').eq('key', 'environment').maybeSingle())
      .then((r) => setTest((r.data?.value as { name?: string } | null)?.name === 'staging'))
      .catch(() => {});
  }, []);
  if (!test) return null;
  return (
    <div role="status" className="sticky top-0 z-[60] bg-amber-400 text-amber-950 text-xs sm:text-sm font-semibold px-3 py-1.5 flex items-center justify-center gap-1.5 text-center">
      <FlaskConical size={14} className="flex-shrink-0" /> TEST COPY — not the live system. Made-up customers; nothing here reaches real people.
    </div>
  );
}
