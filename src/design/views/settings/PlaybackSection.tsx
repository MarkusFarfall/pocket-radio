import { useState } from "react";
import { Activity } from "lucide-react";
import type { Tab } from "../../nav";
import { setAppPrefs, useAppPrefs, wakeSupported } from "../../../lib/appPrefs";
import { Advanced } from "./shared";
import { player, usePlayer } from "../../../lib/player";
import { getAuddToken, setAuddToken } from "../../../lib/trackRecognizer";
import { toast } from "../../ui/Modal";
import { Segmented, Select, SettingGroup, SettingRow, Toggle } from "../../ui/primitives";

/* -------------------------------- Плеер -------------------------------- */
export function Playback({ onEqualizer }: { onEqualizer: () => void }) {
  const pl = usePlayer();
  const prefs = useAppPrefs();
  const [auddKey, setAuddKey] = useState(() => getAuddToken());

  return (
    <>
      <SettingGroup title="Воспроизведение">
        <SettingRow
          title="Плавный кроссфейд станций"
          desc={
            pl.crossfadeSec > 0
              ? `При переключении новая станция мягко вступает поверх предыдущей за ${pl.crossfadeSec} с без резкого обрыва`
              : "Выключен — станции переключаются мгновенно без наложения"
          }
          stack
        >
          <Segmented
            className="w-full sm:w-auto"
            value={String(pl.crossfadeSec)}
            onChange={(v) => player.setCrossfade(Number(v))}
            options={[
              { id: "0", label: "Выкл" },
              { id: "1.5", label: "1.5 с" },
              { id: "2.5", label: "2.5 с" },
              { id: "4", label: "4 с" },
              { id: "6", label: "6 с" },
            ]}
          />
        </SettingRow>

        <SettingRow
          title="Машина времени прямого эфира"
          desc="Кольцевой буфер до 90 секунд: отматывайте живой эфир на −15/−30 с и мгновенно распознавайте песню. Выключите, если нужен минимальный расход трафика и простое подключение к потоку"
        >
          <Toggle
            checked={pl.timeMachine}
            onChange={(v) => player.setTimeMachine(v)}
            label="Машина времени прямого эфира"
          />
        </SettingRow>

        <SettingRow
          title="Скорость выпусков и подкастов"
          desc={`Ускорение и замедление речи с сохранением естественного тембра голоса (сейчас: ${pl.rate}×)`}
          stack
        >
          <Segmented
            className="w-full sm:w-auto"
            value={String(pl.rate)}
            onChange={(v) => player.setRate(Number(v))}
            options={[
              { id: "0.75", label: "0.75×" },
              { id: "1", label: "1×" },
              { id: "1.25", label: "1.25×" },
              { id: "1.5", label: "1.5×" },
              { id: "1.75", label: "1.75×" },
              { id: "2", label: "2×" },
            ]}
          />
        </SettingRow>

        <SettingRow title="Экономия трафика" desc="HLS — самое низкое качество, меньший буфер, без опроса метаданных и буфера перемотки">
          <Toggle checked={pl.dataSaver} onChange={(v) => player.setDataSaver(v)} label="Экономия трафика" />
        </SettingRow>
        <Advanced>
        <SettingRow title="Не переключать автоматически" desc="При сбое трека или подборки показывать ошибку с кнопкой «Повторить», а не молча листать список">
          <Toggle checked={pl.noAutoSkip} onChange={(v) => player.setNoAutoSkip(v)} label="Не переключать автоматически" />
        </SettingRow>
        <SettingRow title="Не гасить экран" desc={wakeSupported ? "Пока играет эфир, экран не засыпает: удобно для настольного режима" : "Браузер не поддерживает Screen Wake Lock"}>
          <Toggle checked={prefs.wake} disabled={!wakeSupported} onChange={(wake) => setAppPrefs({ wake })} label="Не гасить экран" />
        </SettingRow>
        </Advanced>
        <SettingRow title="Автозапуск последней станции" desc="Браузеры часто запрещают автозапуск звука — тогда станция будет ждать нажатия">
          <Toggle checked={prefs.autoplay} onChange={(autoplay) => setAppPrefs({ autoplay })} label="Автозапуск последней станции" />
        </SettingRow>
        <SettingRow title="Таймер сна" desc="Включается в полноэкранном плеере; звук плавно затихает последние 20 секунд." />
      </SettingGroup>
      <SettingGroup title="Звук и распознавание">
        <SettingRow icon={Activity} title="Эквалайзер" desc="10 полос, профили, предусиление и режим сравнения A/B" stackMobile>
          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <button className="btn btn-ghost btn-sm" onClick={onEqualizer} aria-label="Настроить эквалайзер">Настроить</button>
            <Toggle checked={pl.equalizer.enabled} onChange={(enabled) => player.updateEqualizer({ ...pl.equalizer, enabled })} label="Включить эквалайзер" />
          </div>
        </SettingRow>
        <SettingRow
          title="Резервный ключ AudD (необязательно)"
          desc="Встроенное распознавание треков Shazam работает сразу и бесплатно без ключей. При желании можно указать API-токен audd.io как дополнительный резервный движок."
          stack
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              value={auddKey}
              onChange={(e) => setAuddKey(e.target.value)}
              placeholder="Токен audd.io (необязательно)"
              className="field flex-1 text-sm"
            />
            <button
              type="button"
              className="btn btn-ghost btn-sm shrink-0"
              onClick={() => {
                setAuddToken(auddKey);
                toast(auddKey.trim() ? "Ключ AudD сохранён" : "Ключ AudD очищен", "ok");
              }}
            >
              Сохранить
            </button>
          </div>
        </SettingRow>
      </SettingGroup>
      <SettingGroup title="Приложение">
        <SettingRow title="Стартовый раздел" desc="Открывать при запуске" stackMobile>
          <Select label="Стартовый раздел" value={prefs.startTab} onChange={(v) => setAppPrefs({ startTab: v as Tab })} className="w-full sm:w-44">
            <option value="home">Главная</option>
            <option value="catalog">Каталог</option>
            <option value="playlists">Плейлисты</option>
            <option value="discover">Слушать</option>
            <option value="stats">Статистика</option>
            <option value="tracks">Треки</option>
            <option value="settings">Настройки</option>
          </Select>
        </SettingRow>
      </SettingGroup>
    </>
  );
}
