import type { DragEventHandler } from 'react'

interface DragOrderProps {
  draggable: boolean
  onDragStart: DragEventHandler
  onDragOver: DragEventHandler
  onDrop: DragEventHandler
}

/** 끌어서 순서를 바꿀 수 있는 줄·탭에 붙이는 것들. type이 같은 것끼리만 받는다. */
export function dragOrderProps(type: string, id: string, isEnabled: boolean, onReorder: (draggedId: string, targetId: string) => void): DragOrderProps {
  return {
    draggable: isEnabled,
    onDragStart: (event) => {
      event.dataTransfer.setData(type, id)
      event.dataTransfer.effectAllowed = 'move'
    },
    onDragOver: (event) => {
      if (event.dataTransfer.types.includes(type)) event.preventDefault()
    },
    onDrop: (event) => {
      const draggedId = event.dataTransfer.getData(type)
      if (!draggedId) return
      event.preventDefault()
      event.stopPropagation()
      onReorder(draggedId, id)
    }
  }
}
