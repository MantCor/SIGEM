export default function Footer() {
  return (
    <footer className="h-5 shrink-0 border-t border-line bg-surface">
      <div className="text-center text-xs text-ink-2">
        &copy; {new Date().getFullYear()} SIGEM v1.3
      </div>
    </footer>
  );
}
