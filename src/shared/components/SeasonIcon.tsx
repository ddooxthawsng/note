import {
  Flame,
  Flower2,
  Heart,
  Leaf,
  MoonStar,
  Palette,
  PartyPopper,
  Snowflake,
  Sparkles,
  Star,
  Sun,
} from 'lucide-react'
import type { SeasonalThemeId } from '@/shared/theme/seasonalTheme'

export function SeasonIcon({
  season,
  size = 16,
  className,
}: {
  season: SeasonalThemeId
  size?: number
  className?: string
}) {
  switch (season) {
    case 'noel':
    case 'winter':
      return <Snowflake size={size} className={className} />
    case 'new-year':
      return <PartyPopper size={size} className={className} />
    case 'tet':
      return <Sparkles size={size} className={className} />
    case 'valentine':
      return <Heart size={size} className={className} />
    case 'spring':
      return <Flower2 size={size} className={className} />
    case 'summer':
      return <Sun size={size} className={className} />
    case 'national-day':
      return <Star size={size} className={className} />
    case 'mid-autumn':
      return <MoonStar size={size} className={className} />
    case 'autumn':
      return <Leaf size={size} className={className} />
    case 'halloween':
      return <Flame size={size} className={className} />
    default:
      return <Palette size={size} className={className} />
  }
}
