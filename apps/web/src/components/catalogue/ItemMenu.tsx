// "Kelola" (Manage) dropdown for a content item: asset details, move to
// folder, delete.
import { ChevronDown, FolderInput, Info, MoreHorizontal, Trash2 } from 'lucide-react'
import { tx } from '../../i18n'
import { PopMenu } from '../PopMenu'

export interface ItemMenuProps {
  /** `button` = labelled "Kelola" button (cards), `icon` = ⋯ icon button (table rows). */
  variant: 'button' | 'icon'
  /** Open the asset details page. */
  onDetails: () => void
  onMove?: () => void
  onDelete?: () => void
}

export function ItemMenu({ variant, onDetails, onMove, onDelete }: ItemMenuProps) {
  const labelled = variant === 'button'
  return (
    <PopMenu
      className={labelled ? 'gh-btn ghost small' : 'ui-icon-btn sm'}
      title={labelled ? undefined : tx('Kelola', 'Manage')}
      align={labelled ? 'left' : 'right'}
      items={[
        {
          icon: <Info size={16} strokeWidth={1.75} />,
          label: tx('Detail aset', 'Asset details'),
          onClick: onDetails
        },
        onMove && {
          icon: <FolderInput size={16} strokeWidth={1.75} />,
          label: tx('Pindahkan ke folder…', 'Move to folder…'),
          onClick: onMove
        },
        onDelete && {
          icon: <Trash2 size={16} strokeWidth={1.75} />,
          label: tx('Hapus', 'Delete'),
          onClick: onDelete,
          danger: true
        }
      ]}
    >
      {labelled ? (
        <>
          <MoreHorizontal size={14} strokeWidth={1.75} /> {tx('Kelola', 'Manage')}{' '}
          <ChevronDown size={13} strokeWidth={1.75} />
        </>
      ) : (
        <MoreHorizontal size={15} strokeWidth={1.75} />
      )}
    </PopMenu>
  )
}
