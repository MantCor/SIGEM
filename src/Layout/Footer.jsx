export default function Footer() {
  return (
    <footer className="bg-white border-t border-slate-200 shadow-2xs shrink-0 z-30 h-5">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center text-xs text-slate-500">
        &copy; {new Date().getFullYear()} SIGEM v1.3
      </div>
    </footer>
  );
}
