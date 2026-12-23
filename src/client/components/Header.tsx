import { orgLabel } from "../../shared/profile.ts";
import type { Route } from "../router.ts";
import { useProfile } from "../store.ts";
import { JobBar } from "./JobBar.tsx";
import { KinMark } from "./Kintaro.tsx";

const NAV = [
	{ name: "plan", label: "おすすめの制度", to: "/plan" },
	{ name: "search", label: "制度を探す", to: "/search" },
	{ name: "schedule", label: "スケジュール", to: "/schedule" },
] as const;

/** 画面の上の帯 */
export function Header({ route, showOrg = true }: { route: Route; showOrg?: boolean }) {
	const p = useProfile();
	// 見本の団体には「（架空）」を付ける
	const org = orgLabel(p) ?? "団体の情報";
	return (
		<header class="top" data-kt-top data-kt-stage>
			<a class="brand" href="/" aria-label="助成金太郎">
				助成
				<KinMark />
				太郎
			</a>
			<nav aria-label="メニュー">
				{NAV.map((n) =>
					route.name === n.name ? (
						<span key={n.name} aria-current="page">
							{n.label}
						</span>
					) : (
						<a key={n.name} href={n.to}>
							{n.label}
						</a>
					),
				)}
			</nav>
			<JobBar route={route} />
			{showOrg &&
				(route.name === "profile" ? (
					<span class="org" title={org}>
						{org}
					</span>
				) : (
					<a class="org" href="/profile" title={org}>
						{org}
					</a>
				))}
		</header>
	);
}
