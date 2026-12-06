// π, line style. One SVG rig; the mood attribute on the wrapper picks the animation (styles.css).
import { memo } from "react";
import type { Mood } from "../lib/persona.ts";

function Eyes({ xl, xr, y }: { xl: number; xr: number; y: number }) {
	return (
		<>
			<g className="eyes open">
				<g className="pupils">
					<circle cx={xl} cy={y} r={3.2} fill="var(--fg)" />
					<circle cx={xr} cy={y} r={3.2} fill="var(--fg)" />
				</g>
			</g>
			<g className="eyes happy" fill="none" stroke="var(--fg)" strokeWidth={3} strokeLinecap="round">
				<path d={`M${xl - 5} ${y + 1.5} Q${xl} ${y - 5} ${xl + 5} ${y + 1.5}`} />
				<path d={`M${xr - 5} ${y + 1.5} Q${xr} ${y - 5} ${xr + 5} ${y + 1.5}`} />
			</g>
			<g className="eyes x" stroke="var(--bad)" strokeWidth={3} strokeLinecap="round">
				<path d={`M${xl - 4} ${y - 4}l8 8M${xl + 4} ${y - 4}l-8 8`} />
				<path d={`M${xr - 4} ${y - 4}l8 8M${xr + 4} ${y - 4}l-8 8`} />
			</g>
		</>
	);
}

export const Mascot = memo(function Mascot({ mood, size = 40, label }: { mood: Mood; size?: number; label?: string }) {
	return (
		<span data-mood={mood} style={{ display: "inline-flex", width: size, height: size * (128 / 120), flex: "none" }} role="img" aria-label={label ?? `pi is ${mood}`}>
			<svg className="m" viewBox="0 0 120 128" width="100%" height="100%" style={{ overflow: "visible" }}>
				<ellipse className="shadow" cx="60" cy="121" rx="30" ry="4.5" fill="var(--fg)" opacity=".1" />
				<g className="think" fill="var(--brand)">
					<circle cx="92" cy="14" r="3.2" />
					<circle cx="101" cy="9" r="3.8" />
					<circle cx="111" cy="4" r="4.4" />
				</g>
				<g className="gear">
					<circle cx="108" cy="70" r="8" fill="none" stroke="var(--brand)" strokeWidth="4.5" strokeDasharray="3.2 3" />
					<circle cx="108" cy="70" r="3" fill="var(--brand)" />
				</g>
				<g className="spark" stroke="var(--ok)" strokeLinecap="round">
					<path d="M14 30h8M18 26v8" strokeWidth="2.6" />
					<path d="M100 18h8M104 14v8" strokeWidth="2.6" />
					<path d="M106 52h6M109 49v6" strokeWidth="2.2" />
				</g>
				<text className="ask" x="96" y="20" fontSize="22" fontWeight="700" fill="var(--brand)" fontFamily="var(--font)">?</text>
				<g className="body">
					<g className="leg leg-l">
						<path className="stroke" d="M42 52 C42 72 41 88 34 104" fill="none" stroke="var(--fg)" strokeWidth="6" strokeLinecap="round" />
					</g>
					<g className="leg leg-r">
						<path className="stroke" d="M78 52 C78 74 80 90 92 98" fill="none" stroke="var(--fg)" strokeWidth="6" strokeLinecap="round" />
					</g>
					<path className="stroke" d="M14 40 C34 33 78 30 106 35" fill="none" stroke="var(--fg)" strokeWidth="6" strokeLinecap="round" />
					<circle className="dot" cx="106" cy="35" r="5" fill="var(--brand)" />
					<Eyes xl={53} xr={67} y={58} />
				</g>
			</svg>
		</span>
	);
});
