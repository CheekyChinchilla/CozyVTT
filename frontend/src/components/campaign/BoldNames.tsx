// ============================================
// BoldNames
// A sentence whose names of controls, between two pairs of asterisks, are
// shown in bold: "Tick **Line the grid up** to set it by hand."
// ============================================

export default function BoldNames({ text }: { text: string }) {
  return <>{text.split('**').map((part, i) => (i % 2 === 1 ? <strong key={i} className="font-semibold">{part}</strong> : part))}</>;
}
