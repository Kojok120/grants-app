import { render } from "preact";
// 共通の見た目を先に読む。画面ごとの CSS (screens/*.css) が同じ強さのセレクタで上書きできるように
import "./base.css";
import { App } from "./app.tsx";

const el = document.getElementById("app");
if (el) render(<App />, el);
