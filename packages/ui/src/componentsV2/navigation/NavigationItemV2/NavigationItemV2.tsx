import '@corefoundry-labs/forge-tokens/theme-v2/tokens.css';
import {
  createElement,
  forwardRef,
  type AnchorHTMLAttributes,
  type ElementType,
  type MouseEvent,
  type ReactNode,
} from 'react';
import styles from './NavigationItemV2.module.css';

export type NavigationItemV2Orientation = 'horizontal' | 'vertical';
export type NavigationItemV2Current = 'page' | 'step' | 'location' | 'date' | 'time' | true;

type NavigationItemV2Own = {
  label: ReactNode;
  icon?: ReactNode;
  /** Optional supplementary content, such as a count. Shown in the horizontal layout only. */
  trailing?: ReactNode;
  orientation?: NavigationItemV2Orientation;
  /** Marks the item that represents the current location. Sets aria-current. */
  active?: boolean;
  /** The aria-current token used while active. Defaults to "page". */
  current?: NavigationItemV2Current;
  disabled?: boolean;
  /**
   * The element or router link component to render. Defaults to "a" when href is
   * given and "button" otherwise. Router components must forward their ref and
   * accept className, aria-* and data-* props.
   */
  as?: ElementType;
  href?: string;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  /** Extra props for the rendered element, for example a router's "to". */
  componentProps?: Record<string, unknown>;
};

export type NavigationItemV2Props = NavigationItemV2Own &
  Omit<AnchorHTMLAttributes<HTMLElement>, keyof NavigationItemV2Own | 'children'>;

export const NavigationItemV2 = forwardRef<HTMLElement, NavigationItemV2Props>(function NavigationItemV2(
  {
    label,
    icon,
    trailing,
    orientation = 'horizontal',
    active = false,
    current = 'page',
    disabled = false,
    as,
    href,
    className,
    onClick,
    componentProps,
    ...rest
  },
  ref,
) {
  const tag: ElementType = as ?? (href === undefined ? 'button' : 'a');
  const native = typeof tag === 'string';
  const isButton = tag === 'button';
  const vertical = orientation === 'vertical';

  const handleClick = (event: MouseEvent<HTMLElement>) => {
    if (disabled) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };

  return createElement(
    tag,
    {
      ...rest,
      ...componentProps,
      ref,
      ...(isButton ? { type: 'button', disabled } : undefined),
      ...(!isButton && disabled
        ? { 'aria-disabled': true, tabIndex: -1 }
        : undefined),
      // A disabled link must not be followable: drop the destination.
      ...(href !== undefined && !(native && disabled) ? { href } : undefined),
      ...(active && !disabled ? { 'aria-current': current } : undefined),
      'data-orientation': orientation,
      'data-active': active && !disabled ? '' : undefined,
      'data-disabled': disabled ? '' : undefined,
      className: [styles.root, className].filter(Boolean).join(' '),
      onClick: handleClick,
    },
    icon != null && (
      <span className={styles.icon} aria-hidden="true">
        {icon}
      </span>
    ),
    <span className={styles.label}>{label}</span>,
    !vertical && trailing != null && <span className={styles.trailing}>{trailing}</span>,
  );
});
