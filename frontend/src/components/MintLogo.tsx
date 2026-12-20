export function MintLogo({
  variant = "light",
  showWordmark = true,
}: {
  variant?: "light" | "dark";
  showWordmark?: boolean;
}) {
  const isLight = variant === "light";
  return (
    <span className="inline-flex items-center gap-2.5 select-none whitespace-nowrap shrink-0">
      <svg
        width="28"
        height="28"
        viewBox="0 0 28 28"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          width="28"
          height="28"
          rx="8"
          fill={isLight ? "#70DDB0" : "#153D32"}
        />
        <path
          d="M7 18.5V10.5L11.5 14.5L14 11.5L17.5 15.5L21 9.5"
          stroke={isLight ? "#102B25" : "#70DDB0"}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="7" cy="18.5" r="1.8" fill={isLight ? "#102B25" : "#70DDB0"} />
        <circle cx="21" cy="9.5" r="1.8" fill={isLight ? "#102B25" : "#70DDB0"} />
      </svg>
      {showWordmark && (
        <span
          className={`text-[17px] font-bold tracking-[-0.02em] font-display ${
            isLight ? "text-white" : "text-[#153D32]"
          }`}
        >
          MINT
        </span>
      )}
    </span>
  );
}
