import { render } from '@testing-library/react'
import { screen, fireEvent, waitFor } from '@testing-library/dom'
import '@testing-library/jest-dom'
import type { Setting } from '@/actions/db/settings-actions'
import { ContentSafetyCard } from './content-safety-card'

// The Radix packages are aliased to one generic mock in jest; use a plain switch.
jest.mock('@/components/ui/switch', () => ({
  Switch: ({
    checked,
    onCheckedChange,
    ...props
  }: {
    checked?: boolean
    onCheckedChange?: (checked: boolean) => void
    id?: string
    disabled?: boolean
  }) => (
    <button
      {...props}
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange?.(!checked)}
    />
  ),
}))

function row(key: string, value: string): Setting {
  return {
    id: 1,
    key,
    value,
    description: null,
    category: 'content_safety',
    isSecret: false,
    createdAt: null,
    updatedAt: null,
  }
}

describe('ContentSafetyCard (fork)', () => {
  it('shows the environment defaults until a setting row exists', () => {
    render(
      <ContentSafetyCard
        settings={[]}
        defaults={{ piiGate: true, moderation: false, fileCheck: true }}
        onSave={jest.fn()}
      />
    )
    expect(screen.getByLabelText('Personal-identifier check')).toBeChecked()
    expect(screen.getByLabelText('OpenAI moderation')).not.toBeChecked()
    expect(screen.getAllByText(/default from environment/)).toHaveLength(3)
  })

  it('lets a saved row override the default', () => {
    render(
      <ContentSafetyCard
        settings={[row('SAFETY_PII_BLOCK', 'false')]}
        defaults={{ piiGate: true, moderation: true, fileCheck: true }}
        onSave={jest.fn()}
      />
    )
    expect(screen.getByLabelText('Personal-identifier check')).not.toBeChecked()
    expect(screen.getByLabelText('OpenAI moderation')).toBeChecked()
  })

  it('saves each switch as its own setting', async () => {
    const onSave = jest.fn(async () => {})
    render(
      <ContentSafetyCard
        settings={[]}
        defaults={{ piiGate: true, moderation: true, fileCheck: true }}
        onSave={onSave}
      />
    )
    fireEvent.click(screen.getByLabelText('OpenAI moderation'))
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          key: 'SAFETY_OPENAI_MODERATION',
          value: 'false',
          category: 'content_safety',
          isSecret: false,
        })
      )
    )
  })

  it('turns the file check off on its own', async () => {
    const onSave = jest.fn(async () => {})
    render(
      <ContentSafetyCard
        settings={[]}
        defaults={{ piiGate: true, moderation: true, fileCheck: true }}
        onSave={onSave}
      />
    )
    expect(screen.getByLabelText('File check')).toBeChecked()
    fireEvent.click(screen.getByLabelText('File check'))
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'SAFETY_FILE_PII_BLOCK', value: 'false' })
      )
    )
    expect(onSave).toHaveBeenCalledTimes(1)
  })
})
