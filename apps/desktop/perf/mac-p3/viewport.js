    // Read geometry only after the original frame time and HTML receipt.
    const geometry = lanes.map(({box}) => {
      const pane = box.querySelector('.alpha2-stream')
      const tail = pane.querySelector('.is-streaming .lr-md > :last-child')
      const composer = box.querySelector('.alpha2-composer-input')
      check(!!tail && !!composer, 'pane content missing')
      const frame = box.getBoundingClientRect()
      const clip = pane.getBoundingClientRect()
      const input = composer.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(tail)
      const last = [...range.getClientRects()].at(-1)
      const top = Math.max(frame.top, clip.top, 0)
      const bottom = Math.min(frame.bottom, clip.bottom, innerHeight)
      const left = Math.max(frame.left, clip.left, 0)
      const right = Math.min(frame.right, clip.right, innerWidth)
      return {
        panel: box.clientHeight, viewport: pane.clientHeight, content: pane.scrollHeight,
        gap: pane.scrollHeight - pane.clientHeight - pane.scrollTop,
        tail: !!last && last.height > 0 && last.width > 0 && last.bottom <= bottom + 1 &&
          last.top >= top - 1 && last.right > left && last.left < right,
        composer: input.height > 0 && input.width > 0 &&
          input.top >= Math.max(0, frame.top) - 1 && input.bottom <= Math.min(innerHeight, frame.bottom) + 1 &&
          input.left >= Math.max(0, frame.left) - 1 && input.right <= Math.min(innerWidth, frame.right) + 1,
      }
    })
    await mark(kind + 'Geometry', { geometry })
