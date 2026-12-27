export function IngredionLogo({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap shrink-0 ${className}`}>
      <img
        src="/assets/aistudio/image_d8874ffb.png"
        alt="Ingredion"
        referrerPolicy="no-referrer"
        className="h-12 w-auto object-contain select-none"
      />
    </span>
  );
}
