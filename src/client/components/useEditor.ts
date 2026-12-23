// その場で開く入力欄の開け閉め (団体の情報の「修正」と、おすすめの画面の「入力」)。
// 開いたら入力欄 (first) へ、閉じたら開くボタン (opener) へフォーカスを移す (キーボードの操作の続きから始められるように)
import { useEffect, useRef, useState } from "preact/hooks";

export function useEditor(first: string, opener: string) {
	const [open, setOpen] = useState(false);
	const box = useRef<HTMLDivElement>(null);
	const moved = useRef(false);
	const focusOn = (selector: string) => box.current?.querySelector<HTMLElement>(selector)?.focus();
	useEffect(() => {
		if (moved.current) focusOn(open ? first : opener);
		moved.current = true;
	}, [open]);
	return { open, setOpen, box, focusOn };
}
