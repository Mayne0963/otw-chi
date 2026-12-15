'use client';

import { useState } from 'react';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwButton from '@/components/ui/otw/OtwButton';

export default function MigratePage() {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const checkStatus = async () => {
    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const response = await fetch('/api/admin/migrate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setResult(data.message);
      } else {
        setError(data.error || data.message || 'Status check failed');
      }
    } catch {
      setError('Could not check database status');
    } finally {
      setLoading(false);
    }
  };

  return (
    <OtwPageShell>
      <OtwSectionHeader
        title="Database status"
        subtitle="Check whether the public schema contains tables."
      />

      <div className="mt-6">
        <OtwCard className="p-6">
          <div className="space-y-4">
            <div className="text-sm text-white/80">
              <p>This read-only check counts tables. Use the deployment workflow to verify and apply migrations.</p>
            </div>

            <OtwButton
              onClick={checkStatus}
              disabled={loading}
              variant="gold"
              className="w-auto"
            >
              {loading ? 'Checking…' : 'Check database'}
            </OtwButton>

            {result && (
              <div className="mt-4 p-4 bg-green-500/10 border border-green-500/30 rounded-lg">
                <div className="text-green-400 font-medium mb-2">Database reachable</div>
                <div className="text-sm text-white/80 whitespace-pre-wrap font-mono">
                  {result}
                </div>
              </div>
            )}

            {error && (
              <div className="mt-4 p-4 bg-red-500/10 border border-red-500/30 rounded-lg">
                <div className="text-red-400 font-medium mb-2">Status check failed</div>
                <div className="text-sm text-white/80">
                  {error}
                </div>
              </div>
            )}
          </div>
        </OtwCard>
      </div>
    </OtwPageShell>
  );
}
