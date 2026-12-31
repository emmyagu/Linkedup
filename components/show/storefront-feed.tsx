'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ImagePlus, MessageCircle, Plus, Store, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

type StoreItem = {
  id: string
  name: string
  price: string
  description: string
  photoUrl: string
  createdAt: string
  owner: { id: string; username: string; selfieUrl: string | null }
}

export function StorefrontFeed({
  eventId,
  sessionToken,
  currentUserId,
  ownerId,
  ownerName,
  canManage,
  onTalk,
  onClose,
}: {
  eventId: string
  sessionToken: string
  currentUserId: string
  ownerId: string | null
  ownerName?: string | null
  canManage: boolean
  onTalk: (ownerId: string) => Promise<void>
  onClose: () => void
}) {
  const [items, setItems] = useState<StoreItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [busyItemId, setBusyItemId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  const [description, setDescription] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const previewUrlRef = useRef<string | null>(null)

  const loadItems = useCallback(async () => {
    setIsLoading(true)
    setItems([])
    try {
      const search = ownerId ? `?ownerId=${encodeURIComponent(ownerId)}` : ''
      const response = await fetch(`/api/events/${eventId}/store-items${search}`, {
        headers: { 'x-event-session-token': sessionToken },
        cache: 'no-store',
      })
      const payload = await response.json() as { items?: StoreItem[]; error?: string }
      if (!response.ok || !Array.isArray(payload.items)) {
        throw new Error(payload.error || 'Could not load STOREFRONT.')
      }
      setItems(payload.items)
      setError(null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load STOREFRONT.')
    } finally {
      setIsLoading(false)
    }
  }, [eventId, ownerId, sessionToken])

  useEffect(() => {
    void loadItems()
  }, [loadItems])

  useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
  }, [])

  function choosePhoto(file: File | null) {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    previewUrlRef.current = file ? URL.createObjectURL(file) : null
    setPhoto(file)
  }

  async function addItem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!photo || isSaving) return

    setIsSaving(true)
    setError(null)
    try {
      const formData = new FormData()
      formData.set('photo', photo)
      formData.set('name', name.trim())
      formData.set('price', price.trim())
      formData.set('description', description.trim())
      const response = await fetch(`/api/events/${eventId}/store-items`, {
        method: 'POST',
        headers: { 'x-event-session-token': sessionToken },
        body: formData,
      })
      const payload = await response.json() as { error?: string }
      if (!response.ok) throw new Error(payload.error || 'Could not add this item.')

      setName('')
      setPrice('')
      setDescription('')
      choosePhoto(null)
      await loadItems()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not add this item.')
    } finally {
      setIsSaving(false)
    }
  }

  async function removeItem(itemId: string) {
    setBusyItemId(itemId)
    setError(null)
    try {
      const response = await fetch(`/api/events/${eventId}/store-items`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-event-session-token': sessionToken,
        },
        body: JSON.stringify({ itemId }),
      })
      const payload = await response.json() as { error?: string }
      if (!response.ok) throw new Error(payload.error || 'Could not remove this item.')
      setItems((current) => current.filter((item) => item.id !== itemId))
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Could not remove this item.')
    } finally {
      setBusyItemId(null)
    }
  }

  async function openSeller(owner: StoreItem['owner']) {
    if (owner.id === currentUserId) return
    setBusyItemId(owner.id)
    setError(null)
    try {
      await onTalk(owner.id)
    } catch (talkError) {
      setError(talkError instanceof Error ? talkError.message : 'Could not open a chat with this seller.')
    } finally {
      setBusyItemId(null)
    }
  }

  const heading = ownerId === currentUserId ? 'MY STORE' : 'STOREFRONT'
  const ownedItemCount = items.filter((item) => item.owner.id === currentUserId).length

  return (
    <section className="flex-1 overflow-y-auto px-3 py-4 sm:px-5 sm:py-6">
      <header className="mx-auto mb-5 flex w-full max-w-5xl items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-emerald-400/20 bg-emerald-400/10">
            <Store className="h-5 w-5 text-emerald-300" />
          </div>
          <div className="min-w-0">
            <h2 className="font-bold tracking-wide">{heading}</h2>
            <p className="text-xs text-white/55">Tap to chat with this seller directly. Negotiate in-chat</p>
          </div>
        </div>
        <Button type="button" variant="ghost" size="icon" aria-label="Close STOREFRONT" onClick={onClose}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
      </header>

      {canManage && (
        <form
          onSubmit={(event) => void addItem(event)}
          className="mx-auto mb-5 w-full max-w-5xl space-y-3 rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.04] p-4 sm:p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold">Add a STORE item</h3>
              <p className="mt-1 text-xs text-white/50">{ownedItemCount} of 3 items</p>
            </div>
            <Plus className="h-5 w-5 text-emerald-300" />
          </div>
          {ownedItemCount < 3 && (
            <>
              <label className="flex min-h-28 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-dashed border-white/20 bg-black/20 text-sm text-white/55 hover:border-emerald-300/50">
                {previewUrlRef.current ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={previewUrlRef.current} alt="STORE item preview" className="h-40 w-full object-cover" />
                ) : (
                  <span className="flex flex-col items-center gap-2 p-4">
                    <ImagePlus className="h-6 w-6 text-emerald-300" />
                    Add item photo
                  </span>
                )}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  onChange={(event) => choosePhoto(event.target.files?.[0] ?? null)}
                />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={80}
                  required
                  placeholder="Item name"
                  aria-label="Item name"
                  className="h-10 rounded-xl border border-white/10 bg-black/25 px-3 text-sm text-white outline-none placeholder:text-white/35 focus:border-emerald-300/50"
                />
                <input
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                  maxLength={30}
                  required
                  placeholder="Price (e.g. ₦5,000)"
                  aria-label="Item price"
                  className="h-10 rounded-xl border border-white/10 bg-black/25 px-3 text-sm text-white outline-none placeholder:text-white/35 focus:border-emerald-300/50"
                />
              </div>
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={500}
                required
                rows={3}
                placeholder="Description"
                aria-label="Item description"
                className="w-full resize-y rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-sm text-white outline-none placeholder:text-white/35 focus:border-emerald-300/50"
              />
              <Button type="submit" disabled={isSaving || !photo} className="w-full rounded-xl sm:w-auto">
                {isSaving ? <Spinner className="mr-2 h-4 w-4" /> : <Plus className="mr-2 h-4 w-4" />}
                Add item
              </Button>
            </>
          )}
          {ownedItemCount >= 3 && (
            <p className="text-sm text-white/55">Your STORE is full. Remove an item to add another.</p>
          )}
        </form>
      )}

      {error && <p className="mx-auto mb-4 w-full max-w-5xl rounded-xl border border-red-400/20 bg-red-400/[0.06] p-3 text-sm text-red-300" role="alert">{error}</p>}

      {isLoading ? (
        <div className="flex justify-center py-16"><Spinner className="h-8 w-8" /></div>
      ) : items.length ? (
        <div className="mx-auto grid w-full max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <article key={item.id} className="overflow-hidden rounded-2xl border border-white/10 bg-[#111518] shadow-lg">
              <button
                type="button"
                onClick={() => void openSeller(item.owner)}
                disabled={item.owner.id === currentUserId || busyItemId === item.owner.id}
                className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400 disabled:cursor-default"
                aria-label={item.owner.id === currentUserId ? `${item.name}, your item` : `Chat with ${item.owner.username} about ${item.name}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={item.photoUrl} alt={item.name} className="aspect-[4/3] w-full bg-black/30 object-cover" />
                <div className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="min-w-0 break-words font-semibold text-white">{item.name}</h3>
                    <span className="shrink-0 rounded-full bg-emerald-400/10 px-2.5 py-1 text-sm font-bold text-emerald-200">{item.price}</span>
                  </div>
                  <p className="min-h-10 whitespace-pre-wrap break-words text-sm text-white/55">{item.description}</p>
                  <div className="flex items-center gap-2 border-t border-white/5 pt-3">
                    <span className="text-xs text-white/45">By {item.owner.username}</span>
                    <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-emerald-200">
                      <MessageCircle className="h-3.5 w-3.5" />
                      {item.owner.id === currentUserId ? 'Your item' : 'Chat with seller'}
                    </span>
                  </div>
                </div>
              </button>
              {canManage && item.owner.id === currentUserId && (
                <div className="px-4 pb-4">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyItemId === item.id}
                    onClick={() => void removeItem(item.id)}
                    className="w-full border-white/10 text-white/70"
                  >
                    <Trash2 className="mr-2 h-3.5 w-3.5" />
                    {busyItemId === item.id ? 'Removing…' : 'Remove item'}
                  </Button>
                </div>
              )}
            </article>
          ))}
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-lg flex-col items-center rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-4 py-12 text-center">
          <Store className="mb-3 h-9 w-9 text-emerald-300/70" />
          <p className="font-medium text-white/75">
            {ownerId
              ? `${ownerName ? ownerName : 'This user'} has no items in their STORE yet`
              : 'No STORE items yet'}
          </p>
          <p className="mt-1 text-xs text-white/45">
            {ownerId ? 'This person’s STORE items will appear here when they add them.' : 'New items added during the event will appear here.'}
          </p>
        </div>
      )}
    </section>
  )
}
