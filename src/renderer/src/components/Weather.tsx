import React from 'react'
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudSun, Snowflake, Sun, Wind } from 'lucide-react'
import styles from './SageCards.module.css'

function Sky({ condition, size }: { condition: string; size: number }) {
  const Icon = /雷|thunder/i.test(condition) ? CloudLightning : /雪|snow/i.test(condition) ? Snowflake
    : /雨|rain|drizzle/i.test(condition) ? CloudDrizzle : /雾|霾|fog/i.test(condition) ? CloudFog
    : /多云|partly/i.test(condition) ? CloudSun : /阴|cloud/i.test(condition) ? Cloud
    : /晴|sun|clear/i.test(condition) ? Sun : /风|wind/i.test(condition) ? Wind : null
  return Icon && <Icon size={size} strokeWidth={1.55} aria-hidden className={Icon === Sun || Icon === CloudSun ? styles.sun : styles.cloud} />
}
const degrees = (text: string) => text.trim().replace(/\s*(?:℃|°C|°|摄氏度)$/i, '') + '°'
export default function Weather({city,days,advice}:{city?:string;days:string[][];advice?:string}) {
    const [[date, condition, high, low], ...rest] = days
    return <section className={styles.weather} data-inline={!city} aria-label={(city || '') + '天气'}>
      <div className={styles.location}>{city && <strong>{city}</strong>}<span>{date}</span></div>
      <div className={styles.today}>
        <Sky condition={condition} size={42} />
        <strong aria-label={'最高 ' + degrees(high) + '，最低 ' + degrees(low)}>{degrees(high)} <span>/ {degrees(low)}</span></strong>
        <span>{condition}</span>
      </div>
      {rest.length > 0 && <div className={styles.days}>{rest.map(([day, sky, max, min], index) =>
        <div key={index}><span>{day}</span><Sky condition={sky} size={21} /><span>{sky}</span>
          <strong>{degrees(max)} <span>{degrees(min)}</span></strong></div>)}</div>}
      {advice && <div className={styles.advice}>{advice}</div>}
    </section>
}
