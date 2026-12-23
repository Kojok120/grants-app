// 公開リポ・Issue・お問い合わせフォームのリンク。
// null にすると、リンクも、それを案内する文も出ない (src/client/screens/About.tsx)

export interface SiteLinks {
	/** ソースコードの公開リポ (GitHub) */
	repo: string | null;
	/** 公開リポの Issue */
	issues: string | null;
	/** お問い合わせフォーム */
	form: string | null;
}

export const SITE_LINKS: SiteLinks = {
	repo: "https://github.com/Kojok120/grants-app",
	issues: "https://github.com/Kojok120/grants-app/issues",
	form: "https://docs.google.com/forms/d/e/1FAIpQLSe7uBvpG2dncwJJpJAPGvif3DSgb5MCy0PY1mGBnNJQG_Rj7A/viewform",
};
