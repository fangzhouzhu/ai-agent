import React, { useState } from 'react'
import CustomSelect from './CustomSelect'
import { FormInput } from './FormField'
import AppIcon from './AppIcon'
import styles from './ProjectSelect.module.css'

interface Props {
  projects: Array<{ id: string; name: string }>
  value: string | null
  onChange: (id: string | null) => void
  onCreate?: () => void
  disabled?: boolean
}

export default function ProjectSelect({ projects, value, onChange, onCreate, disabled }: Props) {
  const [query, setQuery] = useState('')
  const selected = projects.find(project => project.id === value)
  const matches = projects.filter(project => project.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const options = [
    ...matches.map(project => ({ value: `project:${project.id}`, label: project.name })),
    ...(onCreate ? [{ value: 'create', label: '新建项目' }] : []),
    { value: 'none', label: '不在项目中工作' },
  ]

  return <CustomSelect
    size="compact"
    rootClassName={styles.root}
    menuClassName={styles.menu}
    ariaLabel={`选择项目：${selected?.name ?? '不在项目中工作'}`}
    title={selected?.name ?? '选择项目'}
    disabled={disabled}
    value={value ? `project:${value}` : 'none'}
    options={options}
    onChange={next => {
      if (next === 'create') onCreate?.()
      else onChange(next === 'none' ? null : next.slice('project:'.length))
    }}
    search={{
      reset: () => setQuery(''),
      field: <FormInput search aria-label="搜索项目" placeholder="搜索项目" value={query} onChange={event => setQuery(event.target.value)} />,
      empty: !matches.length && <p role="status" className={styles.empty}>{projects.length ? '未找到匹配的项目' : '暂无项目'}</p>,
    }}
    renderValue={() => <span className={styles.row}><AppIcon name="folder" size={16} /><span>{selected?.name ?? '选择项目'}</span></span>}
    renderOption={(option, checked) => (
      <span className={styles.row}>
        <AppIcon name={option.value === 'create' ? 'plus' : option.value === 'none' ? 'close' : 'folder'} size={16} />
        <span>{option.label}</span>
        {checked && <AppIcon name="check" size={16} />}
      </span>
    )}
  />
}
