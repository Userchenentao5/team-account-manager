"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import type { RenewalResult } from "@/lib/renewals/confirmation";
import { formatMinor } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const messages = {
  used: "此一次性链接已使用，不能再次办理。需要查看记录请登录后台。",
  unauthorized: "此旧版链接需要管理员登录。请使用最新的免登录确认邮件。",
  invalid: "链接无效，请从正式提醒邮件进入或到后台处理。",
  expired: "链接已过期，请到后台核实并续费。",
  changed: "本期已处理或计费信息已变更，请到后台查看。",
  unavailable: "目标已删除或不再适用，请到后台查看。",
  error: "暂时无法处理，请稍后重试。",
  "amount-required": "请输入符合当前币种精度的正数实收金额。",
  "difference-required": "实收金额与应收不同，请明确确认仍按一个计费周期续期。",
};

export function RenewalConfirmationForm({ token, initial }: { token: string; initial: RenewalResult }) {
  const [result, setResult] = useState(initial);
  const [amount, setAmount] = useState("");
  const [acceptDifference, setAcceptDifference] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (result.status !== "ready" || pending) return;
    setPending(true); setMessage("");
    try {
      const response = await fetch("/api/renewal-confirmation", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, proof: result.proof, receivedAmount: amount, acceptDifference }),
      });
      if (response.status === 401) {
        window.location.assign(`/login?returnTo=${encodeURIComponent(`/renewal-confirmation?token=${token}`)}`);
        return;
      }
      const next: RenewalResult = await response.json();
      if (next.status === "amount-required" || next.status === "difference-required" || next.status === "error") setMessage(messages[next.status]);
      else {
        setResult(next);
        if (next.status === "ready") setMessage("预计日期已变化，请核对新日期后再次确认。");
      }
    } catch { setMessage("连接中断，请重试。重复提交不会重复续期。"); }
    finally { setPending(false); }
  }
  const ready = result.status === "ready" ? result : null;
  const completed = result.status === "completed" ? result : null;
  const target = ready?.target;
  const back = completed || target;
  return <Card>
    <CardHeader>
      <CardTitle as="h1" className="text-2xl">{completed ? "本期已处理" : "邮件续费确认"}</CardTitle>
      <CardDescription>请核实真实付款或到账情况后登记。此操作不发起扣款。</CardDescription>
    </CardHeader>
    <CardContent className="space-y-6">
      {completed && <div role="status" className="space-y-2 rounded-lg border p-4">
        <p className="break-words font-medium">{completed.name}</p>
        <p>原日期：{completed.oldDate.replace("T", " ")}</p>
        <p>本次更新后的日期：{completed.newDate.replace("T", " ")}</p>
        <p className="text-sm text-muted-foreground">这是本次确认的结果。刷新或重复点击不会再次续期。</p>
      </div>}
      {ready && target && <form onSubmit={submit} className="space-y-5">
        {ready.authorization === "bearer" && <p className="text-sm text-muted-foreground">一次性邮件授权，无需登录。提交成功后链接立即失效。</p>}
        <div className="space-y-3 rounded-lg border p-4">
          <h2 className="break-words text-lg font-semibold">{target.name}</h2>
          <p className="break-words text-sm text-muted-foreground">{target.details}</p>
          <dl className="grid gap-3 text-base sm:grid-cols-2">
            <div><dt className="text-sm text-muted-foreground">本期日期</dt><dd>{target.date.replace("T", " ")}</dd></div>
            <div><dt className="text-sm text-muted-foreground">{target.kind === "space" ? "订阅金额" : "本期应收"}</dt><dd>{formatMinor(target.amountMinor, target.minorUnit)} {target.currencyCode}</dd></div>
            <div><dt className="text-sm text-muted-foreground">计费周期</dt><dd>{target.period.count} {({ month: "个月", quarter: "个季度", year: "年" })[target.period.unit]}</dd></div>
            <div><dt className="text-sm text-muted-foreground">预计新日期</dt><dd className="font-medium">{ready.newDate.replace("T", " ")}</dd></div>
          </dl>
        </div>
        {target.kind === "child" && <div className="space-y-3">
          <Label htmlFor="received-amount">实收金额（{target.currencyCode}）</Label>
          <Input id="received-amount" inputMode="decimal" required value={amount} disabled={pending} onChange={e => { setAmount(e.target.value); setAcceptDifference(false); }} aria-describedby="received-help" className="text-base" />
          <p id="received-help" className="text-sm text-muted-foreground">记录实际收到的原币金额，不更改收费配置。</p>
          <label className="flex min-h-11 items-start gap-3 text-sm leading-6"><input type="checkbox" className="mt-1 size-5 shrink-0" checked={acceptDifference} disabled={pending} onChange={e => setAcceptDifference(e.target.checked)} />实收金额与应收不同时，我确认仍按一个计费周期续期。</label>
        </div>}
        {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
        <Button type="submit" disabled={pending} className="min-h-11 w-full">{pending ? "正在确认…" : target.kind === "space" ? "确认已续费并更新日期" : "确认已收款并续期"}</Button>
      </form>}
      {!ready && !completed && <p role="alert">{messages[result.status as keyof typeof messages]}</p>}
      <Link href={back ? `/spaces/${back.spaceId}` : "/spaces"} prefetch={false} className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4">{back ? "查看对应空间（需登录）" : "进入空间管理（需登录）"}</Link>
    </CardContent>
  </Card>;
}
