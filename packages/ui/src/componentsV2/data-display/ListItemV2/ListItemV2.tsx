import '@corefoundry-labs/forge-tokens/theme-v2/tokens.css';
import { ChevronRight } from '@corefoundry-labs/forge-icons';
import {
  createElement,
  forwardRef,
  type AnchorHTMLAttributes,
  type ElementType,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';
import styles from './ListItemV2.module.css';

export type ListItemV2Density = 'compact' | 'comfortable';

type ListItemV2Own = {
  title: ReactNode;
  secondary?: ReactNode;
  /** Leading content. It sits outside the main control, so it may hold its own checkbox or other control. */
  start?: ReactNode;
  /** Trailing content. It sits outside the main control, so it may hold independent actions. */
  end?: ReactNode;
  density?: ListItemV2Density;
  /** Root element. Use "li" inside a list. */
  as?: 'div' | 'li';
  /** Makes the main area a link. */
  href?: string;
  /** Makes the main area a button, or handles the click of a link. */
  onPress?: (event: MouseEvent<HTMLElement>) => void;
  /** Element or router link component for the main area. Defaults to "a" with href, otherwise "button". */
  control?: ElementType;
  /** Shows a trailing chevron on a navigable row. Defaults to true. */
  chevron?: boolean;
  /** Disables the main area. Controls placed in start and end keep their own disabled state. */
  disabled?: boolean;
  /** Props for the main control, such as target, rel or aria-label. */
  controlProps?: Omit<AnchorHTMLAttributes<HTMLElement>, 'href' | 'children' | 'onClick'> & Record<string, unknown>;
};

export type ListItemV2Props = ListItemV2Own & Omit<HTMLAttributes<HTMLElement>, keyof ListItemV2Own | 'children'>;

export const ListItemV2 = forwardRef<HTMLElement, ListItemV2Props>(function ListItemV2(
  {
    title,
    secondary,
    start,
    end,
    density = 'compact',
    as: root = 'div',
    href,
    onPress,
    control,
    chevron = true,
    disabled = false,
    controlProps,
    className,
    ...props
  },
  ref,
) {
  const navigable = href !== undefined || onPress !== undefined || control !== undefined;
  const tag: ElementType = control ?? (href === undefined ? 'button' : 'a');
  const isButton = tag === 'button';

  const content = (
    <>
      <span className={styles.text}>
        <span className={styles.title}>{title}</span>
        {secondary != null && <span className={styles.secondary}>{secondary}</span>}
      </span>
      {navigable && chevron && (
        <span className={styles.chevron} aria-hidden="true">
          <ChevronRight />
        </span>
      )}
    </>
  );

  const main = navigable
    ? createElement(
        tag,
        {
          ...controlProps,
          ...(isButton ? { type: 'button', disabled } : undefined),
          ...(!isButton && disabled ? { 'aria-disabled': true, tabIndex: -1 } : undefined),
          ...(href !== undefined && !(typeof tag === 'string' && disabled) ? { href } : undefined),
          className: [styles.main, controlProps?.className].filter(Boolean).join(' '),
          onClick: (event: MouseEvent<HTMLElement>) => {
            if (disabled) event.preventDefault();
            else onPress?.(event);
          },
        },
        content,
      )
    : <div className={styles.main}>{content}</div>;

  return createElement(
    root,
    {
      ...props,
      ref,
      className: [styles.root, className].filter(Boolean).join(' '),
      'data-density': density,
      'data-navigable': navigable ? '' : undefined,
      'data-disabled': disabled ? '' : undefined,
    },
    start != null && <span className={styles.start}>{start}</span>,
    main,
    end != null && <span className={styles.end}>{end}</span>,
  );
});
