import { useEffect, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Button } from '../ui/button'
import {
  Eye,
  ZoomIn,
  ZoomOut,
  RotateCw,
  Download,
  X,
  User
} from 'lucide-react'

export interface PatientPhotoInfo {
  id?: string
  name: string
  age?: number | string
  gender?: string
  phone?: string
  photoUrl: string
}

export interface PatientPhotoPreviewModalProps {
  patient: PatientPhotoInfo | null
  isOpen: boolean
  onClose: () => void
}

export function PatientPhotoPreviewModal({
  patient,
  isOpen,
  onClose
}: PatientPhotoPreviewModalProps) {
  const [scale, setScale] = useState(1)
  const [rotation, setRotation] = useState(0)

  if (!patient || !patient.photoUrl) return null

  const handleZoomIn = () => setScale(prev => Math.min(prev + 0.25, 3))
  const handleZoomOut = () => setScale(prev => Math.max(prev - 0.25, 0.5))
  const handleRotate = () => setRotation(prev => (prev + 90) % 360)
  const handleReset = () => {
    setScale(1)
    setRotation(0)
  }

  const handleDownload = () => {
    if (!patient.photoUrl) return
    const link = document.createElement('a')
    link.href = patient.photoUrl
    const safeName = (patient.name || 'patient').replace(/[^a-zA-Z0-9]/g, '_')
    link.download = `patient_photo_${safeName}.jpg`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  const handleClose = () => {
    handleReset()
    onClose()
  }

  const metaParts = [
    patient.gender,
    patient.age ? `${patient.age} Yrs` : null,
    patient.phone,
    patient.id ? `ID: ${patient.id.slice(0, 8).toUpperCase()}` : null
  ].filter(Boolean)

  return (
    <Dialog open={isOpen} onOpenChange={open => !open && handleClose()}>
      <DialogContent className="max-w-4xl w-[96vw] p-0 overflow-hidden bg-slate-950 border border-slate-800 rounded-2xl shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header Bar */}
        <DialogHeader className="p-4 bg-slate-900/90 border-b border-slate-800/80 flex flex-row items-center justify-between text-left shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <User className="w-4 h-4 text-teal-400" />
              <DialogTitle className="text-base font-bold text-white tracking-wide">
                {patient.name}
              </DialogTitle>
            </div>
            {metaParts.length > 0 && (
              <p className="text-xs text-slate-400 mt-0.5">
                {metaParts.join(' • ')}
              </p>
            )}
          </div>

          {/* Action Toolbar */}
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleZoomOut}
              disabled={scale <= 0.5}
              className="h-8 w-8 p-0 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg"
              title="Zoom Out"
            >
              <ZoomOut className="w-4 h-4" />
            </Button>
            <button
              type="button"
              onClick={handleReset}
              className="text-[11px] font-mono text-slate-400 hover:text-teal-400 min-w-[42px] text-center select-none cursor-pointer"
              title="Click to reset zoom"
            >
              {Math.round(scale * 100)}%
            </button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleZoomIn}
              disabled={scale >= 3}
              className="h-8 w-8 p-0 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg"
              title="Zoom In"
            >
              <ZoomIn className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleRotate}
              className="h-8 w-8 p-0 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg"
              title="Rotate 90°"
            >
              <RotateCw className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleDownload}
              className="h-8 w-8 p-0 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg"
              title="Download Photo"
            >
              <Download className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleClose}
              className="h-8 w-8 p-0 text-slate-300 hover:text-rose-400 hover:bg-slate-800 rounded-lg ml-1"
              title="Close"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        </DialogHeader>

        {/* Big Image Viewer Container */}
        <div className="flex-1 bg-slate-950 flex items-center justify-center p-4 min-h-[340px] max-h-[75vh] overflow-hidden select-none">
          <div
            className="transition-transform duration-150 ease-out flex items-center justify-center"
            style={{
              transform: `scale(${scale}) rotate(${rotation}deg)`
            }}
          >
            <img
              src={patient.photoUrl}
              alt={patient.name}
              className="max-h-[70vh] max-w-full object-contain rounded-lg shadow-2xl border border-slate-800/60"
            />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export interface PatientAvatarProps {
  photoUrl?: string | null
  name: string
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'custom'
  className?: string
  imgClassName?: string
  patientInfo?: {
    id?: string
    age?: number | string
    gender?: string
    phone?: string
  }
  showPreviewBadge?: boolean
  fallbackClassName?: string
}

export function PatientAvatar({
  photoUrl,
  name,
  size = 'md',
  className = '',
  imgClassName = '',
  patientInfo,
  showPreviewBadge = true,
  fallbackClassName = ''
}: PatientAvatarProps) {
  const [isPreviewOpen, setIsPreviewOpen] = useState(false)
  const [imgFailed, setImgFailed] = useState(false)

  useEffect(() => {
    setImgFailed(false)
  }, [photoUrl])

  // Size Presets
  const sizeClasses = {
    xs: 'w-8 h-8 rounded-md',
    sm: 'w-10 h-10 rounded-xl',
    md: 'w-14 h-14 rounded-2xl',
    lg: 'w-20 h-20 sm:w-24 sm:h-24 rounded-md',
    custom: ''
  }

  const initial = (name || 'P').charAt(0).toUpperCase()
  const resolvedClass = className || sizeClasses[size] || sizeClasses.md

  if (!photoUrl || imgFailed) {
    return (
      <div
        className={`${resolvedClass} ${fallbackClassName || 'bg-teal-50 text-teal-700 font-bold border border-teal-100/80 shadow-sm'} flex items-center justify-center select-none shrink-0`}
      >
        <span className={size === 'xs' ? 'text-xs' : size === 'lg' ? 'text-2xl' : 'text-lg font-bold'}>
          {initial}
        </span>
      </div>
    )
  }

  return (
    <>
      <div
        onClick={() => setIsPreviewOpen(true)}
        className={`relative group cursor-pointer shrink-0 select-none ${resolvedClass}`}
        title="Click to view large photo"
      >
        <img
          src={photoUrl}
          alt={name}
          onError={() => setImgFailed(true)}
          className={`w-full h-full object-cover rounded-[inherit] border border-slate-200/80 shadow-sm transition-transform duration-150 group-hover:brightness-95 ${imgClassName}`}
        />

        {/* Hover Eye Overlay */}
        <div className="absolute inset-0 bg-slate-950/45 opacity-0 group-hover:opacity-100 transition-opacity duration-200 rounded-[inherit] flex flex-col items-center justify-center gap-0.5 pointer-events-none">
          <ZoomIn className={`${size === 'xs' ? 'w-3.5 h-3.5' : size === 'sm' ? 'w-4 h-4' : 'w-6 h-6'} text-white drop-shadow-md`} />
          {size !== 'xs' && size !== 'sm' && (
            <span className="text-[10px] text-white font-bold drop-shadow tracking-tight bg-slate-900/60 px-1.5 py-0.5 rounded-full">
              Preview
            </span>
          )}
        </div>

        {/* Preview Icon Badge */}
        {showPreviewBadge && size !== 'xs' && (
          <div
            className={`absolute ${size === 'lg' ? '-bottom-1.5 -right-1.5 p-1.5' : '-bottom-1 -right-1 p-1'} bg-teal-600 hover:bg-teal-700 text-white rounded-full shadow-lg border-2 border-white ring-1 ring-slate-900/10 transition-transform duration-200 group-hover:scale-110 flex items-center justify-center`}
            title="Preview full-size photo"
          >
            <Eye className={`${size === 'lg' ? 'w-3.5 h-3.5' : 'w-3 h-3'} text-white stroke-[2.5]`} />
          </div>
        )}
      </div>

      {/* Big Preview Modal Dialog */}
      <PatientPhotoPreviewModal
        patient={{
          id: patientInfo?.id,
          name,
          age: patientInfo?.age,
          gender: patientInfo?.gender,
          phone: patientInfo?.phone,
          photoUrl
        }}
        isOpen={isPreviewOpen}
        onClose={() => setIsPreviewOpen(false)}
      />
    </>
  )
}
export default PatientAvatar
