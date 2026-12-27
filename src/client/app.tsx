import { useState } from "preact/hooks";
import { Header } from "./components/Header.tsx";
import { SampleBand } from "./components/SampleBand.tsx";
import { SiteFoot } from "./components/SiteFoot.tsx";
import { useRoute, onLinkClick } from "./router.ts";
import { About } from "./screens/About.tsx";
import { Detail } from "./screens/Detail.tsx";
import { Draft } from "./screens/Draft.tsx";
import { DraftTop } from "./screens/DraftTop.tsx";
import { Main } from "./screens/Main.tsx";
import { NotFound } from "./screens/NotFound.tsx";
import { Plan } from "./screens/Plan.tsx";
import { Profile } from "./screens/Profile.tsx";
import { Schedule } from "./screens/Schedule.tsx";
import { Search } from "./screens/Search.tsx";
import { Terms } from "./screens/Terms.tsx";
import { useSampleTrial } from "./store.ts";

export function App() {
	const route = useRoute();
	const [creating, setCreating] = useState(false);
	// 見本をやめたら、おすすめと下書きの画面を開き直す (見本で押した「選ぶ」「作る」の意図を引き継いで、自分の団体で AI を呼ばないように)
	const who = useSampleTrial() ? "sample" : "own";
	const body = (() => {
		switch (route.name) {
			case "main":
				return <Main />;
			case "profile":
				return <Profile />;
			case "plan":
				return <Plan key={who} />;
			case "search":
				return <Search />;
			case "detail":
				return <Detail key={route.id} id={route.id} />;
			case "schedule":
				return <Schedule />;
			case "draft":
				return <Draft key={`${who} ${route.id}`} id={route.id} onCreating={setCreating} />;
			case "about":
				return <About />;
			case "terms":
				return <Terms />;
			case "notFound":
				return <NotFound />;
		}
	})();
	return (
		<div class="page" onClick={onLinkClick}>
			{/* 下書きの画面だけは、上の帯が制度へ戻る帯に替わる */}
			{route.name === "draft" ? <DraftTop key={route.id} id={route.id} creating={creating} /> : <Header route={route} showOrg={route.name !== "main"} />}
			{route.name !== "main" && <SampleBand />}
			{body}
			<SiteFoot here={route.name === "about"} />
		</div>
	);
}
