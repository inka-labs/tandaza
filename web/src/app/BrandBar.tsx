/** The carbon bar with only the name on it: for pages shown before anyone is signed in. */
export function BrandBar() {
  return (
    <header className="bg-carbon text-white">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center px-4 sm:h-16 sm:px-6">
        <span className="text-xl font-extrabold tracking-[0.01em]">Tandaza</span>
      </div>
    </header>
  );
}
