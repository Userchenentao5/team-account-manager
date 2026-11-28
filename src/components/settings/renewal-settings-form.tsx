"use client";

import { useState, useTransition, type FormEvent } from "react";
import { updateRenewalSettings } from "@/actions/renewal-settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function RenewalSettingsForm({ baseUrl }: { baseUrl: string }) {
  const [value, setValue] = useState(baseUrl);
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  function submit(event: FormEvent) {
    event.preventDefault();
    start(async () => {
      try {
        const result = await updateRenewalSettings(value);
        setMessage(result.ok ? "邮件确认入口设置已保存。" : result.error ?? "保存失败，请重试。");
      } catch { setMessage("保存失败，请重试。"); }
    });
  }
  return <Card>
    <CardHeader>
      <CardTitle>邮件续费确认入口</CardTitle>
      <CardDescription>空间和子账号提醒共用此地址。正式邮件提供一次性免登录确认链接，收件设备需要能够访问该站点。</CardDescription>
    </CardHeader>
    <CardContent>
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="renewal-base-url">系统访问地址</Label>
          <Input id="renewal-base-url" type="url" value={value} onChange={e => setValue(e.target.value)} placeholder="https://accounts.example.com" aria-describedby="renewal-url-help" disabled={pending} className="text-base" />
          <p id="renewal-url-help" className="text-sm text-muted-foreground">支持 HTTP 或 HTTPS，可填写当前访问系统的 IP 与端口。留空时继续发送普通提醒；模板预览和测试邮件不可办理。</p>
        </div>
        {message && <p role="status" className="text-sm">{message}</p>}
        <Button type="submit" disabled={pending} className="min-h-11">{pending ? "保存中…" : "保存确认入口"}</Button>
      </form>
    </CardContent>
  </Card>;
}
