import React from 'react'
import CustomSelect, { type CustomSelectOption } from './CustomSelect'

/**
 * Shared form controls.
 *
 * These wrap the unified `.ui-field` / `.ui-btn` styles defined in global.css
 * so every page renders inputs, textareas, selects and buttons with one
 * consistent height (36px), radius (10px), padding and focus treatment.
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
  variant?: 'default' | 'primary' | 'outline' | 'danger'
}

const variantClass = {
  default: '',
  primary: 'ui-btn-primary',
  outline: 'ui-btn-outline',
  danger: 'ui-btn-danger',
} as const

/** Unified action button. */
export function FormButton({ variant = 'default', className, type, ...rest }: ButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      className={`ui-btn ${variantClass[variant]} ${className ?? ''}`.trim()}
      {...rest}
    />
  )
}
