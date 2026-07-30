import Image from "next/image";

// Zerion (the tooling) and Polygon (the chain funds land on) sit quietly at the end of
// the page rather than competing with the title.
//
// Neither needs an inversion filter: the Zerion mark is a blue circle with a white
// glyph and the Polygon mark is solid purple, so both hold up on the dark canvas and in
// light mode. Note they are not the same shape or hue — Polygon's purple is its own
// brand colour, deliberately not recoloured to match --color-primary.

export default function BrandFooter() {
  return (
    <footer className="mt-4 border-t border-border pt-8">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
        <span className="label-field">Built with</span>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <a
            href="https://zerion.io/agents"
            target="_blank"
            rel="noreferrer"
            title="Zerion"
            className="transition hover:brightness-125"
          >
            <Image
              src="/zerion-circle.svg"
              alt="Zerion"
              width={28}
              height={28}
              unoptimized
              className="h-7 w-7"
            />
          </a>

          <span aria-hidden className="text-sm text-ink-subdued">
            &times;
          </span>

          <a
            href="https://polygon.technology"
            target="_blank"
            rel="noreferrer"
            title="Polygon"
            className="transition hover:brightness-125"
          >
            {/* Not square (428×400), so height is fixed and width left auto rather
                than forcing h-7 w-7 and squashing the mark. */}
            <Image
              src="/polygon-icon.png"
              alt="Polygon"
              width={428}
              height={400}
              className="h-7 w-auto"
            />
          </a>
        </div>
      </div>
    </footer>
  );
}
