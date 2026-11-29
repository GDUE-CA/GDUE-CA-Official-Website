"use client";

/**
 * useListQuery —— 列表页筛选条件与 URL 的双向绑定（P0-2）
 *
 * 为什么不用 effect 同步：
 *   setState-in-effect 会带来「先渲染旧值再渲染新值」的级联渲染，
 *   本项目 eslint 也会报 react-hooks/set-state-in-effect。
 *   这里改成「setter 内直接写 URL」，一次交互只产生一次路由替换。
 *
 * 用法：
 *   const q = useListQuery(["status", "type"] as const);
 *   q.values.status          // 当前值（初次读 URL，缺省为空串）
 *   q.setValue("status", v)  // 设置一项，并同步到 ?status=v
 *   q.setMany({ status: "", type: "activity" }) // 一次改多项，只替换一次 URL
 *   q.clear()                // 全部清空，URL 去掉这些参数
 *
 * 空值 / 等于默认值的项不写进 URL，保证复制出去的链接干净。
 */

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type ListQueryValues<K extends string> = Record<K, string>;

export interface ListQuery<K extends string> {
  values: ListQueryValues<K>;
  setValue: (key: K, value: string) => void;
  setMany: (patch: Partial<ListQueryValues<K>>) => void;
  clear: () => void;
  /** 是否与默认值/空值不同，用于「已筛选」小红点 */
  isActive: (key: K) => boolean;
}

function readValues<K extends string>(
  params: { get: (k: string) => string | null },
  keys: readonly K[],
  defaults?: Partial<ListQueryValues<K>>,
): ListQueryValues<K> {
  const out = {} as ListQueryValues<K>;
  for (const k of keys) out[k] = params.get(k) ?? defaults?.[k] ?? "";
  return out;
}

export function useListQuery<K extends string>(
  keys: readonly K[],
  defaults?: Partial<ListQueryValues<K>>,
): ListQuery<K> {
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  // 初次挂载时按 URL 还原；之后由 setter 维护，避免 effect 里 setState
  const [values, setValues] = useState<ListQueryValues<K>>(() => readValues(search, keys, defaults));
  const valuesRef = useRef(values);
  // router.replace 尚未生效时，用 ref 记住最新查询串，
  // 否则同一 tick 内两次 setValue 会互相覆盖
  const searchRef = useRef(search.toString());

  const keysKey = keys.join(",");
  const defaultsKey = JSON.stringify(defaults ?? {});

  /** 写 URL + 更新内部状态（唯一出口，只在事件/定时器里调用） */
  function commit(next: ListQueryValues<K>) {
    const params = new URLSearchParams(searchRef.current);
    for (const k of keys) {
      const v = next[k] ?? "";
      if (v && v !== (defaults?.[k] ?? "")) params.set(k, v);
      else params.delete(k);
    }
    const qs = params.toString();
    searchRef.current = qs;
    valuesRef.current = next;
    setValues(next);
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function setValue(key: K, value: string) {
    if (valuesRef.current[key] === value) return;
    commit({ ...valuesRef.current, [key]: value });
  }

  function setMany(patch: Partial<ListQueryValues<K>>) {
    commit({ ...valuesRef.current, ...patch });
  }

  function clear() {
    commit(readValues({ get: () => null }, keys));
  }

  function isActive(key: K) {
    const v = values[key];
    return !!v && v !== (defaults?.[key] ?? "");
  }

  // 浏览器前进/后退：URL 变了但组件没卸载，需要把值拉回来
  useEffect(() => {
    const ks = (keysKey ? keysKey.split(",") : []) as K[];
    const defs = JSON.parse(defaultsKey) as Partial<ListQueryValues<K>>;
    function onPop() {
      const qs = window.location.search.replace(/^\?/, "");
      if (qs === searchRef.current) return;
      const next = readValues(new URLSearchParams(qs), ks, defs);
      searchRef.current = qs;
      valuesRef.current = next;
      setValues(next);
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [keysKey, defaultsKey]);

  return { values, setValue, setMany, clear, isActive };
}
