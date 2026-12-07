import TimezoneGlobe from '@/components/TimezoneGlobe';

export const metadata = {
  title: 'World Timezones Globe | Gareth Furnell',
  description:
    'Interactive 3D WebGL globe visualizing the official international standard timezone boundaries, real-time solar terminator, and live world clocks.',
};

export default function TimezonesPage() {
  return (
    <div className="min-h-screen text-white font-sans selection:bg-sky-500/30">
      <main className="w-full px-6 md:px-12 lg:px-24 pb-24 animate-in fade-in slide-in-from-bottom-4 duration-700">
        <TimezoneGlobe />
      </main>
    </div>
  );
}
