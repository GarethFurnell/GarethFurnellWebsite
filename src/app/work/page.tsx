import Link from 'next/link';
import { ArrowRight, Globe2 } from 'lucide-react';

export const metadata = {
  title: 'Work | Gareth Furnell',
  description: 'Selected projects and professional work.',
};

export default function WorkPage() {
  return (
    <div className="min-h-screen text-white font-sans selection:bg-zinc-800">
      <main className="w-full px-6 md:px-12 lg:px-24 pb-24 animate-in fade-in slide-in-from-bottom-4 duration-700">
        <div className="mb-12">
          <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white mb-4">
            Selected Projects
          </h2>
          <p className="text-zinc-400 max-w-2xl text-lg">
            A showcase of my recent professional work and creative technology experiments.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Link
            href="/timezones"
            className="group relative overflow-hidden rounded-3xl border border-zinc-800 bg-gradient-to-br from-sky-950/30 via-zinc-950/90 to-black p-7 sm:p-8 hover:border-sky-500/50 transition-all duration-300 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4 mb-5">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 group-hover:scale-105 transition-transform">
                  <Globe2 className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-[11px] font-mono uppercase tracking-wider text-sky-400">
                    Three.js · WebGL · GLSL
                  </span>
                  <h3 className="text-xl sm:text-2xl font-semibold text-white">
                    World Timezones 3D Globe
                  </h3>
                </div>
              </div>
              <ArrowRight className="w-5 h-5 text-zinc-500 group-hover:text-sky-300 group-hover:translate-x-1 transition-all shrink-0 mt-1" />
            </div>

            <p className="text-zinc-400 text-sm sm:text-base leading-relaxed mb-5">
              Interactive 3D Earth visualizing the official international standard timezone boundaries, real-time solar terminator shader with night city lights, Natural Earth coastlines, and synchronized IANA world clocks.
            </p>

            <div className="flex flex-wrap gap-2 text-xs font-mono text-zinc-400">
              <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800">
                International Borders
              </span>
              <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800">
                24h UTC Scrubber
              </span>
              <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800">
                Live World Clocks
              </span>
            </div>
          </Link>
        </div>
      </main>
    </div>
  );
}
