// 案内役のキャラクター (鉛筆をかついだ金太郎) と、題字の中の印「金」。
// どれも飾りなので読み上げない。出す所と出さない所は限ってあり、読む所 (結果の一覧・制度の詳細・下書きの本文) には出さない。
// 髪が紺なので、紺の地に直に置かない
import type { ComponentChildren } from "preact";
import "./Kintaro.css";

const INK = "#1B2233";
const SKIN = "#F6BE98";
const CHEEK = "#EC8468";
const RED = "#D63A2B";
const RED_DARK = "#A92A1E";
const CREAM = "#FFF6E6";
const MOUTH = "#8E2C22";
/** 紙に書いた文字の線 */
const TEXT_LINE = "#8D99B3";

/** 「金」の字。書体に頼らず線で描く。x・y は左上、size は 1 辺 */
const Kin = ({ x, y, size, color, width }: { x: number; y: number; size: number; color: string; width: number }) => (
	<g transform={`translate(${x} ${y}) scale(${size / 24})`} fill="none" stroke={color} stroke-width={width} stroke-linecap="round" stroke-linejoin="round">
		<path d="M12 2.2 2.6 9.6M12 2.2l9.4 7.4M7.4 10.6h9.2M4.8 15h14.4M12 10.6v11M7.4 17.3l1.3 2.3M16.6 17.3l-1.3 2.3M3 21.8h18" />
	</g>
);

/** 題字の「金」。腹掛けに見立てた赤い印。大きさは字に合わせる (base.css の .brand)。public/favicon.svg も同じ形 */
export const KinMark = () => (
	<svg aria-hidden="true" viewBox="0 0 32 32">
		<path d="M8 1.5h16l6.5 12c.8 10-6 17-14.5 17S.7 23.5 1.5 13.5z" fill={RED} />
		<Kin x={6.5} y={6.3} size={19} color="#fff" width={2.8} />
	</svg>
);

// ---------- 体の部品 ----------

const OpenEye = ({ x, dx, dy = 0.5, r = 3.5 }: { x: number; dx: number; dy?: number; r?: number }) => (
	<>
		<circle cx={x} cy="52" r="6.6" fill="#fff" />
		<circle cx={x + dx} cy={52 + dy} r={r} fill={INK} />
	</>
);

const EYES = {
	open: () => (
		<>
			<OpenEye x={47} dx={1} />
			<OpenEye x={73} dx={-1} />
		</>
	),
	/** 手もとを見る */
	down: () => (
		<>
			<OpenEye x={47} dx={1.5} dy={3} r={3.3} />
			<OpenEye x={73} dx={-1.5} dy={3} r={3.3} />
		</>
	),
	happy: () => <path d="M41 54c2-6 10-6 12 0M67 54c2-6 10-6 12 0" fill="none" stroke={INK} stroke-width="3.2" stroke-linecap="round" />,
	/** 片方は虫めがねに隠れる */
	one: () => <OpenEye x={47} dx={1} />,
};

const MOUTHS = {
	smile: () => <path d="M53 64c3 5.5 11 5.5 14 0z" fill={MOUTH} stroke={INK} stroke-width="2" stroke-linejoin="round" />,
	shut: () => <path d="M55 66c3 2.4 7 2.4 10 0" fill="none" stroke={INK} stroke-width="2.6" stroke-linecap="round" />,
	round: () => <circle cx="60" cy="67" r="3" fill={MOUTH} stroke={INK} stroke-width="1.6" />,
};

const Head = ({ eyes, mouth }: { eyes: keyof typeof EYES; mouth: keyof typeof MOUTHS }) => (
	<>
		<path d="M60 7C33 7 18 25 18 48v18c0 4 2 6 6 6h72c4 0 6-2 6-6V48C102 25 87 7 60 7z" fill={INK} />
		<path d="M28 35h64v17c0 18-14 28-32 28S28 70 28 52z" fill={SKIN} />
		<path d="M60 8v-5M55 9l-4-4M65 9l4-4" stroke={INK} stroke-width="3.4" stroke-linecap="round" />
		<path d="M40 43c3-2 8-2.2 11-.6M80 43c-3-2-8-2.2-11-.6" fill="none" stroke={INK} stroke-width="4.2" stroke-linecap="round" />
		{EYES[eyes]()}
		<ellipse cx="38" cy="63" rx="5.6" ry="4.4" fill={CHEEK} />
		<ellipse cx="82" cy="63" rx="5.6" ry="4.4" fill={CHEEK} />
		{MOUTHS[mouth]()}
	</>
);

const Legs = () => <path d="M49 112v14M71 112v14" stroke={SKIN} stroke-width="13" stroke-linecap="round" />;

/** 胴と腹掛け */
const Body = () => (
	<>
		<rect x="38" y="74" width="44" height="46" rx="18" fill={SKIN} />
		<path d="M45 77h30l9 15c1 16-10 26-24 26S35 108 36 92z" fill={RED} />
		<path d="M45 77h30" stroke={RED_DARK} stroke-width="4" stroke-linecap="round" />
		<Kin x={48} y={86} size={24} color={CREAM} width={2.5} />
	</>
);

const Arm = ({ d }: { d: string }) => <path d={d} fill="none" stroke={SKIN} stroke-width="11" stroke-linecap="round" stroke-linejoin="round" />;
/** 下ろした左の腕 */
const ARM_DOWN = "M42 86C31 89 27 97 30 106";

/** 鉛筆。x・y は中心、turn は傾き (度) */
function Pencil({ x, y, turn, length, width: w }: { x: number; y: number; turn: number; length: number; width: number }) {
	const h = length / 2;
	const wood = length - 26;
	return (
		<g transform={`translate(${x} ${y}) rotate(${turn})`}>
			<path d={`M${-w / 2} ${14 - h}L0 ${-h}L${w / 2} ${14 - h}z`} fill="#F3D9B1" />
			<path d={`M-2.4 ${5.2 - h}L0 ${-h}L2.4 ${5.2 - h}z`} fill={INK} />
			<rect x={-w / 2} y={14 - h} width={w} height={wood} fill="#F2B321" />
			<path d={`M${-w / 6} ${14 - h}v${wood}M${w / 6} ${14 - h}v${wood}`} stroke="#C98B0E" stroke-width="1.4" />
			<rect x={-w / 2} y={h - 12} width={w} height="5" fill="#C9D2E0" />
			<rect x={-w / 2} y={h - 7} width={w} height="8" rx="3" fill="#EF8D86" />
		</g>
	);
}

// ---------- 姿 ----------

interface Pose {
	viewBox: string;
	/** もとの大きさ (px)。変えるときは、置く側の CSS で幅と高さを上書きする */
	size: readonly [width: number, height: number];
	draw: () => ComponentChildren;
}

const POSES = {
	/** 鉛筆をかついで立つ */
	stand: {
		viewBox: "16 0 122 134",
		size: [127, 140],
		draw: () => (
			<>
				<Pencil x={103} y={62} turn={28} length={92} width={14} />
				<Legs />
				<Arm d={ARM_DOWN} />
				<Body />
				<Head eyes="open" mouth="smile" />
				<Arm d="M78 88C92 92 98 86 96 77" />
			</>
		),
	},
	/** 虫めがねで探す。この姿だけ左右に少し揺れる (Kintaro.css) */
	search: {
		viewBox: "12 0 104 134",
		size: [109, 140],
		draw: () => (
			<>
				<Legs />
				<Arm d={ARM_DOWN} />
				<Body />
				<Head eyes="one" mouth="round" />
				<path d="M84 66l14 24" stroke={INK} stroke-width="6.5" stroke-linecap="round" />
				<circle cx="74" cy="52" r="14.5" fill="#DCEBFF" stroke={INK} stroke-width="4" />
				<circle cx="74" cy="52" r="9" fill="#fff" />
				<circle cx="75" cy="52.5" r="5" fill={INK} />
				<Arm d="M78 90C90 98 100 98 99 90" />
			</>
		),
	},
	/** 机の紙に書く */
	write: {
		viewBox: "0 0 122 136",
		size: [126, 140],
		draw: () => (
			<>
				<Body />
				<Head eyes="down" mouth="shut" />
				<path d="M14 100h92l8 32H6z" fill="#fff" stroke={INK} stroke-width="2.6" stroke-linejoin="round" />
				<path d="M26 109h40M24 116h52M22 123h34" stroke={TEXT_LINE} stroke-width="2.6" stroke-linecap="round" />
				<Pencil x={92} y={92} turn={212} length={64} width={12} />
				<Arm d="M80 86C94 88 98 94 92 100" />
				<Arm d="M40 88C29 92 26 98 32 104" />
			</>
		),
	},
	/** できた書類をかかげる */
	done: {
		viewBox: "4 -4 134 138",
		size: [136, 140],
		draw: () => (
			<>
				<g transform="rotate(10 116 26)">
					<rect x="98" y="2" width="36" height="46" rx="2" fill="#fff" stroke={INK} stroke-width="2.6" />
					<path d="M105 13h22M105 21h22M105 29h14" stroke={TEXT_LINE} stroke-width="2.6" stroke-linecap="round" />
				</g>
				<Legs />
				<Body />
				<Head eyes="happy" mouth="smile" />
				<Arm d="M78 88C96 88 110 74 112 50" />
				<Arm d="M42 88C28 90 18 84 13 74" />
			</>
		),
	},
	/** 書類の上の端から顔を出す。絵の下の端を、書類の上の端に合わせて置く */
	peek: {
		viewBox: "0 0 146 92",
		size: [146, 92],
		draw: () => (
			<g transform="translate(6 0)">
				<Pencil x={112} y={46} turn={24} length={88} width={14} />
				<rect x="36" y="74" width="48" height="18" fill={RED} />
				<Head eyes="open" mouth="smile" />
				<path d="M22 92v-4a7 7 0 0 1 14 0v4zM84 92v-4a7 7 0 0 1 14 0v4z" fill={SKIN} />
			</g>
		),
	},
} satisfies Record<string, Pose>;

/** キャラクター。class は置く場所と大きさ */
export function Kintaro({ pose, class: place = "" }: { pose: keyof typeof POSES; class?: string }) {
	const { viewBox, size, draw } = POSES[pose];
	return (
		<svg aria-hidden="true" class={`kt is-${pose} ${place}`} width={size[0]} height={size[1]} viewBox={viewBox}>
			{draw()}
		</svg>
	);
}
