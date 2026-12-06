// One icon family: 24-unit grid, 1.8 stroke, round joins. Sized by the parent's font size.
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function Icon({ size = 20, children, ...rest }: P & { children: React.ReactNode }) {
	return (
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
			{children}
		</svg>
	);
}

export const Back = (p: P) => <Icon {...p}><path d="M15 5l-7 7 7 7" /></Icon>;
export const Plus = (p: P) => <Icon {...p}><path d="M12 5v14M5 12h14" /></Icon>;
export const Search = (p: P) => <Icon {...p}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></Icon>;
export const Send = (p: P) => <Icon {...p}><path d="M12 19V5M6 11l6-6 6 6" /></Icon>;
export const Stop = (p: P) => <Icon {...p}><rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none" /></Icon>;
export const Clip = (p: P) => <Icon {...p}><path d="M20 11.5l-8.2 8.2a5 5 0 01-7.1-7.1l8.5-8.5a3.3 3.3 0 014.7 4.7l-8.4 8.4a1.7 1.7 0 01-2.4-2.4l7.7-7.7" /></Icon>;
export const Mic = (p: P) => <Icon {...p}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21" /></Icon>;
export const Wave = (p: P) => <Icon {...p}><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" /></Icon>;
export const Bell = (p: P) => <Icon {...p}><path d="M6 9.5a6 6 0 0112 0c0 4.5 2 6 2 6H4s2-1.5 2-6zM10 19a2.2 2.2 0 004 0" /></Icon>;
export const BellOff = (p: P) => <Icon {...p}><path d="M8.5 4.6A6 6 0 0118 9.5c0 2.2.5 3.7 1 4.6M6.2 6.6A6 6 0 006 9.5c0 4.5-2 6-2 6h11.5M10 19a2.2 2.2 0 004 0M3 3l18 18" /></Icon>;
export const Gear = (p: P) => <Icon {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-2.9 1.2V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-2.9-1.2l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00-1.2-2.9H3a2 2 0 110-4h.1a1.7 1.7 0 001.2-2.9l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 002.9-1.2V3a2 2 0 114 0v.1a1.7 1.7 0 002.9 1.2l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 001.2 2.9H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z" /></Icon>;
export const Pulse = (p: P) => <Icon {...p}><path d="M3 12h4l2.5-6 5 12 2.5-6H21" /></Icon>;
export const Inbox = (p: P) => <Icon {...p}><path d="M4 13l2.5-7.5h11L20 13v5a1.5 1.5 0 01-1.5 1.5h-13A1.5 1.5 0 014 18v-5zM4 13h4.5l1.5 2.5h4l1.5-2.5H20" /></Icon>;
export const Chats = (p: P) => <Icon {...p}><path d="M5 17.5V7a2 2 0 012-2h10a2 2 0 012 2v7a2 2 0 01-2 2H9l-4 3.5v-2" /></Icon>;
export const Close = (p: P) => <Icon {...p}><path d="M6 6l12 12M18 6L6 18" /></Icon>;
export const Check = (p: P) => <Icon {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></Icon>;
export const Chevron = (p: P) => <Icon {...p}><path d="M7 10l5 5 5-5" /></Icon>;
export const Terminal = (p: P) => <Icon {...p}><path d="M5 8l4 4-4 4M12 16h7" /></Icon>;
export const Folder = (p: P) => <Icon {...p}><path d="M3.5 7.5A1.5 1.5 0 015 6h4l2 2h8a1.5 1.5 0 011.5 1.5v8A1.5 1.5 0 0119 19H5a1.5 1.5 0 01-1.5-1.5z" /></Icon>;
export const Copy = (p: P) => <Icon {...p}><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5V6a1.5 1.5 0 00-1.5-1.5H6A1.5 1.5 0 004.5 6v8A1.5 1.5 0 006 15.5h2.5" /></Icon>;
export const Play = (p: P) => <Icon {...p}><path d="M8 5.5v13l10.5-6.5z" /></Icon>;
export const Bolt = (p: P) => <Icon {...p}><path d="M13 3L5 13.5h6L10.5 21 19 10h-6z" /></Icon>;
export const Branch = (p: P) => <Icon {...p}><circle cx="6.5" cy="5.5" r="2" /><circle cx="6.5" cy="18.5" r="2" /><circle cx="17.5" cy="7.5" r="2" /><path d="M6.5 7.5v9M17.5 9.5c0 4-4.5 4-9 6.5" /></Icon>;
export const Repo = (p: P) => <Icon {...p}><path d="M6 4.5h11.5v13H7.5A1.5 1.5 0 006 19M6 19a1.5 1.5 0 001.5 1.5h10V17.5M6 19V4.5" /></Icon>;
export const Upload = (p: P) => <Icon {...p}><path d="M7 17.5a4.5 4.5 0 01-.6-9A6 6 0 0118 9.5a4 4 0 01-.5 8M12 12v8M9 15l3-3 3 3" /></Icon>;
export const Pin = (p: P) => <Icon {...p}><path d="M9 4.5h6M10 4.5v5.5l-3.5 4h11L14 10V4.5M12 14v6" /></Icon>;
export const More = (p: P) => <Icon {...p}><circle cx="6" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="18" cy="12" r="1.3" fill="currentColor" stroke="none" /></Icon>;
export const External = (p: P) => <Icon {...p}><path d="M14 5h5v5M19 5l-8 8M17 14v4a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 015 18V8.5A1.5 1.5 0 016.5 7H10" /></Icon>;
