import React from 'react'

/**
 * Shared form controls.
 *
 * These wrap the unified `.ui-field` / `.ui-btn` styles defined in global.css
 * so every page renders inputs, textareas and buttons with one consistent
 * height (36px), radius (10px), padding and focus ring. Components that own
 * their bespoke chrome (InputBar, ConversationSearch, ProjectSelect,
 * CreateProjectDialog) intentionally do NOT use these.
 */

type InputProps = React.InputHTMLAttributes<HTMLInputElement> & {
  /** Render as a search field (native search styling removed). */
  search?: boolean
}

/** Unified single-line text / number / search / url / time input. */
export const FormInput = React.forwardRef<HTMLInputElement, InputProps>(
  function FormInput({ search, className, type, ...rest }, ref) {
    return (
      <input
        ref={ref}
        type={search ? 'search' : type}
        className={`ui-field ${className ?? ''}`.trim()}
        {...rest}
      />
    )
  }
)

type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>

/** Unified multi-line input. */
export const FormTextarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  function FormTextarea({ className, ...rest }, ref) {
    return <textarea ref={ref} className={`ui-field ${className ?? ''}`.trim()} {...rest} />
  }
)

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
