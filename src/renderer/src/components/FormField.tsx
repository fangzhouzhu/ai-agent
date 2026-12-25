import React from 'react'
import AppIcon, { type IconName } from './AppIcon'
import CustomSelect, { type CustomSelectOption } from './CustomSelect'

/**
 * Shared form controls.
 *
 * Native form controls share the field and button styles in global.css.
 */

type InputProps = React.InputHTMLAttributes<HTMLInputElement> & {
  /** Render as a search field (native search styling removed). */
  search?: boolean
  variant?: 'quiet'
}

/** Unified single-line text / number / search / url / time input. */
export const FormInput = React.forwardRef<HTMLInputElement, InputProps>(
  function FormInput({ search, className, type, variant, ...rest }, ref) {
    return (
      <input
        ref={ref}
        type={search ? 'search' : type}
        className={`ui-field ${variant === 'quiet' ? 'ui-field-quiet ' : ''}${className ?? ''}`.trim()}
        {...rest}
      />
    )
  }
)

/** Convenience: numeric input with min / max / step. */
export const FormNumberInput = React.forwardRef<HTMLInputElement, InputProps>(
  function FormNumberInput({ className, ...rest }, ref) {
    return <FormInput ref={ref} type="number" className={className} {...rest} />
  }
)

/** Convenience: time picker (native). */
export const FormTimeInput = React.forwardRef<HTMLInputElement, InputProps>(
  function FormTimeInput({ className, ...rest }, ref) {
    return <FormInput ref={ref} type="time" className={className} {...rest} />
  }
)

type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & { variant?: 'quiet' }

/** Unified multi-line input. */
export const FormTextarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  function FormTextarea({ className, variant, ...rest }, ref) {
    return <textarea ref={ref} className={`ui-field ${variant === 'quiet' ? 'ui-field-quiet ' : ''}${className ?? ''}`.trim()} {...rest} />
  }
)

type SelectProps = {
  value: string
  options: CustomSelectOption[]
  onChange: (value: string) => void | Promise<void>
  disabled?: boolean
  title?: string
  id?: string
  ariaLabel?: string
  size?: 'default' | 'compact'
  className?: string
  placeholder?: string
  renderValue?: (option: CustomSelectOption) => React.ReactNode
  renderOption?: (option: CustomSelectOption, selected: boolean) => React.ReactNode
}

/** Unified dropdown select (wraps CustomSelect with shared sizing). */
export function FormSelect({ className, ...rest }: SelectProps) {
  return <CustomSelect rootClassName={className} {...rest} />
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'outline' | 'danger' | 'cancel'
}

const variantClass = {
  default: '',
  cancel: 'ui-btn-cancel',
  primary: 'ui-btn-primary',
  outline: 'ui-btn-outline',
  danger: 'ui-btn-danger',
} as const

/** Unified action button. */
export const FormButton = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function FormButton({ variant = 'default', className, type = 'button', ...rest }, ref) {
    return <button ref={ref} type={type} className={['ui-btn', variantClass[variant], className].filter(Boolean).join(' ')} {...rest} />
  }
)

type PrimaryButtonProps = Omit<ButtonProps, 'variant'> & {
  /** A toggle may turn into a secondary cancel action without losing focus. */
  variant?: 'primary' | 'cancel'
  icon: IconName
  children: React.ReactNode
}

export const PrimaryButton = React.forwardRef<HTMLButtonElement, PrimaryButtonProps>(
  function PrimaryButton({ icon, children, variant = 'primary', ...props }, ref) {
    return <FormButton ref={ref} variant={variant} {...props}>
      <AppIcon name={icon} size={16} />{children}
    </FormButton>
  }
)
