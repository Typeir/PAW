/**
 * Figure Atom
 *
 * @fileoverview Big tabular number over small caption, used for budget card
 * token counts.
 *
 * @module @paw/gui/presentation/atoms/figure
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

/**
 * Figure props. Pass to {@link Figure}.
 *
 * @interface FigureProps
 * @property {string} value - The figure.
 * @property {string} caption - Caption beneath it.
 */
export interface FigureProps {
  readonly value: string;
  readonly caption: string;
}

/**
 * Captioned figure.
 *
 * @param {FigureProps} props - The figure props.
 * @returns {JSX.Element} The figure.
 */
export function Figure({ value, caption }: FigureProps) {
  return (
    <figure>
      <span className='big'>{value}</span>
      <figcaption className='cap'>{caption}</figcaption>
    </figure>
  );
}
