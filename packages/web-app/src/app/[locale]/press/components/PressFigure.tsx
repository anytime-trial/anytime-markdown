import type { ReactNode } from 'react';

import styles from '../press.module.css';

interface PressFigureProps {
  /** 図版の下に置く写真説明。「説明＝出典」の順で書く */
  caption: ReactNode;
  children: ReactNode;
  /** figure 自体に足すクラス（余白など、置き場所ごとの調整） */
  className?: string;
  /**
   * 静止画を網点の印刷写真として見せる。
   *
   * Why not: 操作できる埋め込み（ビューア・地図）には付けない。グラフや状態表示が
   * 色で意味を運んでおり、モノクロにすると読み取れなくなる。
   */
  halftone?: boolean;
}

/**
 * 紙面の図版。細罫の枠に図を収め、枠の下に図番号と写真説明を置く。
 *
 * 図番号は CSS カウンタ（`.root` で reset）で振る。図版の増減や並べ替えで
 * 番号を付け直さずに済ませるためで、コンポーネント側は番号を持たない。
 */
export function PressFigure({ caption, children, className, halftone = false }: Readonly<PressFigureProps>) {
  const figureClass = className ? `${styles.plate} ${className}` : styles.plate;
  const frameClass = halftone ? `${styles.plateFrame} ${styles.plateHalftone}` : styles.plateFrame;
  return (
    <figure className={figureClass}>
      <div className={frameClass}>{children}</div>
      <figcaption className={styles.plateCaption}>
        {/* 末尾の空白は読み上げ用。無いと図番号と説明が 1 語につながる（見た目の間隔は margin が持つ） */}
        <span className={styles.plateNo} />{' '}
        {caption}
      </figcaption>
    </figure>
  );
}
