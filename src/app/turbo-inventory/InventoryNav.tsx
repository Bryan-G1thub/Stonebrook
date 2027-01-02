import Link from "next/link";

const LINKS = [
  { href: "/turbo-inventory", id: "all", label: "Everything" },
  { href: "/turbo-inventory/main", id: "main", label: "Main" },
  { href: "/turbo-inventory/turbo-tcg", id: "turbo-tcg", label: "Turbo TCG" },
  { href: "/turbo-inventory/auctions", id: "auctions", label: "Auctions" },
  { href: "/turbo-inventory/history", id: "history", label: "History" },
  { href: "/turbo-inventory/sold", id: "sold", label: "Sold" },
] as const;

export type InventoryNavId = (typeof LINKS)[number]["id"];

export default function InventoryNav({ current }: { current: InventoryNavId }) {
  return (
    <nav
      aria-label="Inventory"
      className="mt-4 flex flex-wrap gap-2"
    >
      {LINKS.map((link) => {
        const active = link.id === current;
        return (
          <Link
            key={link.id}
            href={link.href}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${
              active
                ? "bg-zinc-900 text-white"
                : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
            }`}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
