/** Catalog selection for forms that own their model choice. */
import { useCallback, useMemo, useState, type ComponentProps } from 'react'
import {
  Button, IconChevronDownOutlineRegular, Menu,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types'
import type { ModelCatalogFailure, ModelProviderGroup } from '@deepseek-ai/dsh-api-settings-controller/types'
import type { ModelDirectoryState } from './directory.ts'
import { orderModelProviders } from './provider-order.ts'
import css from './ModelPicker.module.css'

type MenuEntry = NonNullable<ComponentProps<typeof Menu>['items']>[number]
const NO_GROUPS: readonly ModelProviderGroup[] = []

type PickerProps = Pick<FactoryComponentPropsOf<'model.selection.picker'>, 'selection' | 'disabled' | 'onSelect' | 'reload' | 't'>
type PickerData = {
  groups: readonly ModelProviderGroup[]
  failures: readonly ModelCatalogFailure[]
  status: ModelDirectoryState['status']
  error: string | null
}

/**
 * Present one choice menu over either model catalog source.
 * @param props - controlled form choice, model availability and labels.
 * @returns the anchored picker menu.
 */
const ModelPickerMenu = ({ selection, disabled, onSelect, groups, failures, status, error, reload, t }: PickerProps & PickerData) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const ordered = useMemo(() => orderModelProviders(groups).map(group => ({
    group,
    index: new TextSearchIndex(group.models, model => ({
      fuzzy: [model.name, model.id], substring: [model.description],
    })),
  })), [groups])
  const picked = selection === null ? undefined
    : groups.find(group => group.id === selection.provider)?.models.find(model => model.id === selection.model)
  const label = picked?.name ?? selection?.model ?? t('trigger.fallback')
  const choices = new Map<string, ModelSelection>()
  const items: MenuEntry[] = []

  for (const { group, index } of ordered) {
    const models = query === '' ? group.models : index.search(query)
    if (models.length === 0) continue
    const name = group.id === 'deepseek-account' ? t('provider.account') : group.name
    items.push({ type: 'label', id: group.id, text: name })
    for (const model of models) {
      const id = JSON.stringify([group.id, model.id])
      const effort = model.reasoning?.defaultEffort
      choices.set(id, { provider: group.id, model: model.id, ...effort === undefined ? {} : { reasoningEffort: effort },
        ...selection?.contextBudget === undefined ? {} : { contextBudget: selection.contextBudget } })
      items.push({ id, label: model.name })
    }
  }
  for (const failure of failures) {
    const name = failure.id === 'deepseek-account' ? t('provider.account') : failure.name
    items.push({ id: `failure/${failure.id}`, label: t('warning.groupLoad', { name, message: failure.message }), disabled: true })
  }
  if (error !== null) items.push({ id: 'error', label: t('error.action', { message: error }), disabled: true })
  if (status === 'idle' || status === 'loading') items.push({ id: 'loading', label: t('status.loading'), disabled: true })

  const toggleMenu = useCallback(() => { setOpen(!open); setQuery('') }, [open])
  const closeMenu = useCallback(() => { setOpen(false) }, [])
  const selectItem = useCallback((id: string) => {
    if (id === 'reload') {
      reload()
      return
    }
    const choice = choices.get(id)
    if (choice === undefined) return
    onSelect(selection?.provider === choice.provider && selection.model === choice.model ? selection : choice)
    setOpen(false)
  }, [choices, onSelect, reload, selection])

  return (
    <Menu
      open={open && !disabled}
      anchor={(
        <Button variant="outline" className={css.trigger} disabled={disabled}
          aria-haspopup="menu" aria-expanded={open && !disabled}
          aria-label={selection === null ? t('trigger.selectAria') : t('trigger.aria', { model: label })}
          onClick={toggleMenu}
          icon={<IconChevronDownOutlineRegular />}>
          {label}
        </Button>
      )}
      items={items}
      selectedId={selection === null ? undefined : JSON.stringify([selection.provider, selection.model])}
      onSelect={selectItem}
      {...error === null ? {} : { footer: [{ id: 'reload', label: t('action.reload') }] }}
      onClose={closeMenu}
      search={{
        label: t('search.placeholder'), clearLabel: t('search.clear'), value: query, onChange: setQuery,
        emptyMessage: query === '' ? t('empty.models') : t('search.empty'), skipAutoFocusOnTouch: true,
      }}
      maxVisibleRows={7}
      portal
    />
  )
}

/**
 * Pick one model using the Session's shared directory.
 * @param props - form choice, callback and Session directory.
 * @returns the model picker for a Session-scoped form.
 */
export const ModelPicker = ({ useDirectory, ...props }: FactoryComponentPropsOf<'model.selection.picker'>) => (
  <ModelPickerMenu {...props} {...useDirectory(state => state)} />
)

/**
 * Pick one model using the Host catalog without a Session.
 * @param props - form choice, callback and shared catalog.
 * @returns the model picker for a root-scoped form.
 */
export const CatalogModelPicker = ({ useCatalog, ...props }: FactoryComponentPropsOf<'model.selection.catalog-picker'>) => {
  const { value, status, error } = useCatalog(state => state)
  return <ModelPickerMenu {...props} groups={value?.groups ?? NO_GROUPS} failures={value?.failures ?? []} status={status} error={error} />
}
