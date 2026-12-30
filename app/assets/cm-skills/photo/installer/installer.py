#!/usr/bin/env python3
# -*- coding: utf-8 -*-
#
# 66AI 图像工作室 for GIMP 3 — Windows 一键安装器 v1.2.0
# 特性: 统一账号登录 (cm.66ai.biz) + 98元全能捆绑校验 + 一键安装/卸载
# 打包: pyinstaller --onefile --windowed --icon=..\branding\logo-66ai.ico
#       --add-data "..\freetour-ai.py;." --add-data "..\freetour-ai-panel.py;."
#       --add-data "..\branding\logo-66ai.ico;." installer.py
#
# 只有已开通「全能捆绑 ¥98/月」（全软件通用）的统一账号才能安装使用。
# 登录成功后账号写入 GIMP 用户配置 (freetour-ai.conf [account]) 供插件运行时校验。

import json
import os
import shutil
import sys
import glob
import urllib.request
import urllib.error
import ssl
import tkinter as tk
from tkinter import messagebox
import webbrowser

APP_NAME = "66AI 图像工作室 for GIMP 3"
APP_VERSION = "1.2.0"
PLUGIN_DIR_NAME = "freetour-ai"
PLUGIN_FILES = ["freetour-ai.py", "freetour-ai-panel.py"]

AUTH_API = "https://cm.66ai.biz/api/gimp/login"
PAY_URL = "https://cm.66ai.biz/pay"
REG_URL = "https://cm.66ai.biz/pay"
SSL_CTX = ssl.create_default_context()


def resource_path(name):
    """PyInstaller onefile 解包目录, 或源码运行时的脚本目录。"""
    base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base, name)


def find_plugin_targets():
    """返回 [(label, plugdir, ok)], ok 表示这是 GIMP 3.x 的插件目录。"""
    results = []
    appdata = os.environ.get("APPDATA", "")
    root = os.path.join(appdata, "GIMP")
    if os.path.isdir(root):
        for entry in sorted(glob.glob(os.path.join(root, "3.*"))):
            if os.path.isdir(entry):
                plug = os.path.join(entry, "plug-ins")
                results.append((os.path.basename(entry), plug, True))
        for entry in sorted(glob.glob(os.path.join(root, "2.*"))):
            if os.path.isdir(entry):
                plug = os.path.join(entry, "plug-ins")
                results.append((os.path.basename(entry) + " (2.x 不兼容本插件)", plug, False))
    return results


def gimp_conf_path(plugdir=None):
    """GIMP 用户配置目录下的 freetour-ai.conf。plugdir 形如 .../GIMP/3.0/plug-ins"""
    if plugdir:
        return os.path.join(os.path.dirname(os.path.normpath(plugdir)), "freetour-ai.conf")
    appdata = os.environ.get("APPDATA", "")
    roots = sorted(glob.glob(os.path.join(appdata, "GIMP", "3.*")))
    if roots:
        return os.path.join(roots[-1], "freetour-ai.conf")
    return os.path.join(appdata, "GIMP", "3.0", "freetour-ai.conf")


def api_login(username, password):
    """调统一账号登录 API。返回 (ok: bool, data: dict, err: str)"""
    payload = json.dumps({
        "username": username, "password": password,
        "hostname": os.environ.get("COMPUTERNAME", "Windows"),
        "device_id": f"setup-{APP_VERSION}",
    }).encode("utf-8")
    req = urllib.request.Request(AUTH_API, data=payload, method="POST",
                                 headers={"Content-Type": "application/json",
                                          "User-Agent": "66AI-GIMP-Setup/" + APP_VERSION})
    try:
        with urllib.request.urlopen(req, timeout=12, context=SSL_CTX) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
            return bool(data.get("ok")), data, ""
    except urllib.error.HTTPError as e:
        try:
            data = json.loads(e.read().decode("utf-8", "replace"))
            return False, data, data.get("error") or f"HTTP {e.code}"
        except Exception:
            return False, {}, f"HTTP {e.code}"
    except Exception as e:
        return False, {}, f"网络错误: {e}"


def gimp_running():
    try:
        import subprocess
        out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq gimp-3*.exe"],
                             capture_output=True, text=True, timeout=5).stdout
        return ".exe" in out.lower() and "PID" in out
    except Exception:
        return False


def is_installed(plugdir):
    return os.path.isfile(os.path.join(plugdir, PLUGIN_DIR_NAME, "freetour-ai.py"))


class InstallerApp:
    def __init__(self, root):
        self.root = root
        self.targets = find_plugin_targets()
        self.selected = tk.StringVar()
        self.user = None            # 登录成功后的账号信息 dict
        root.title(APP_NAME)
        root.resizable(False, False)
        root.configure(bg="#f4f6fb")
        try:
            root.iconbitmap(resource_path("logo-66ai.ico"))
        except Exception:
            pass
        self.show_login()

    # ================================================================ 登录页
    def show_login(self):
        self.page = tk.Frame(self.root, bg="#f4f6fb")
        self.page.pack(fill="both", expand=True)

        header = tk.Frame(self.page, bg="#5b2fd4", height=110)
        header.pack(fill="x")
        header.pack_propagate(False)
        tk.Label(header, text="66AI 图像工作室", font=("Microsoft YaHei UI", 20, "bold"),
                 bg="#5b2fd4", fg="white").pack(pady=(22, 0))
        tk.Label(header, text="for GIMP 3.x   ·   统一账号登录后安装",
                 font=("Microsoft YaHei UI", 10), bg="#5b2fd4", fg="#d8ccff").pack()

        card = tk.Frame(self.page, bg="white", highlightthickness=1,
                        highlightbackground="#ddd5f7")
        card.pack(padx=26, pady=(24, 8), fill="x")
        inner = tk.Frame(card, bg="white")
        inner.pack(padx=22, pady=18)

        tk.Label(inner, text="登录 66AI 统一账号", font=("Microsoft YaHei UI", 13, "bold"),
                 bg="white", fg="#222").grid(row=0, column=0, columnspan=2, sticky="w", pady=(0, 4))
        tk.Label(inner, text="仅限已开通「全能捆绑 ¥98/月 · 全软件通用」的账号", font=("Microsoft YaHei UI", 9),
                 bg="white", fg="#888").grid(row=1, column=0, columnspan=2, sticky="w", pady=(0, 12))

        tk.Label(inner, text="账号", font=("Microsoft YaHei UI", 10), bg="white", fg="#444"
                 ).grid(row=2, column=0, sticky="w", pady=4)
        self.e_user = tk.Entry(inner, font=("Microsoft YaHei UI", 11), width=28)
        self.e_user.grid(row=2, column=1, pady=4, padx=(10, 0), ipady=3)

        tk.Label(inner, text="密码", font=("Microsoft YaHei UI", 10), bg="white", fg="#444"
                 ).grid(row=3, column=0, sticky="w", pady=4)
        self.e_pass = tk.Entry(inner, font=("Microsoft YaHei UI", 11), width=28, show="*")
        self.e_pass.grid(row=3, column=1, pady=4, padx=(10, 0), ipady=3)

        self.btn_login = tk.Button(inner, text="登 录", command=self.do_login,
                                   bg="#5b2fd4", fg="white", relief="flat", cursor="hand2",
                                   font=("Microsoft YaHei UI", 11, "bold"), padx=20, pady=5)
        self.btn_login.grid(row=4, column=0, columnspan=2, sticky="ew", pady=(16, 4))

        self.lbl_msg = tk.Label(card, text="", bg="white", fg="#c22",
                                font=("Microsoft YaHei UI", 9.5), wraplength=430, justify="left")
        self.lbl_msg.pack(padx=16, pady=(0, 10))

        foot = tk.Frame(self.page, bg="#f4f6fb")
        foot.pack(pady=(8, 14))
        tk.Button(foot, text="没有账号? 注册 / 开通 ¥98 全能捆绑 →", command=lambda: webbrowser.open(REG_URL),
                  bd=0, bg="#f4f6fb", fg="#5b2fd4", cursor="hand2",
                  font=("Microsoft YaHei UI", 9.5, "underline")).pack()
        self.e_user.focus_set()
        self.root.bind("<Return>", lambda e: self.do_login())
        self._center()

    def _center(self):
        self.root.update_idletasks()
        w, h = self.root.winfo_reqwidth(), self.root.winfo_reqheight()
        self.root.geometry(f"{w}x{h}+{(self.root.winfo_screenwidth() - w) // 2}"
                           f"+{max(40, (self.root.winfo_screenheight() - h) // 2 - 30)}")

    def do_login(self):
        username = self.e_user.get().strip()
        password = self.e_pass.get()
        if not username or not password:
            self.lbl_msg.config(text="请输入账号和密码", fg="#c22")
            return
        self.btn_login.config(state="disabled", text="验证中…")
        self.lbl_msg.config(text="", fg="#c22")
        self.root.update_idletasks()
        ok, data, err = api_login(username, password)
        self.btn_login.config(state="normal", text="登 录")
        if not ok:
            msg = err or "登录失败"
            if data.get("error"):
                msg = data["error"]
            if "尝试过于频繁" in msg:
                msg += "（请稍后再试）"
            self.lbl_msg.config(
                text=msg + "\n· 还没有账号或未开通? 点下方链接到 cm.66ai.biz/pay 注册并开通 98 元全能捆绑",
                fg="#c22")
            return
        if not data.get("sub_active"):
            until = data.get("sub_until") or "未开通"
            self.lbl_msg.config(
                text=f"该账号的「全能捆绑 ¥98/月」未生效（状态: {until}）。\n"
                     f"本插件仅限已开通 ¥98/月 全能捆绑（全软件通用）的用户使用。\n"
                     f"请登录 cm.66ai.biz 后到充值中心开通, 开通后回来重新登录。",
                fg="#c22")
            if messagebox.askyesno(APP_NAME,
                    "该账号未开通「全能捆绑 ¥98/月」（全软件通用）。\n\n现在打开充值页面开通?"):
                webbrowser.open(data.get("pay_url") or PAY_URL)
            return
        self.user = data
        self.show_install_page()

    # =============================================================== 安装页
    def show_install_page(self):
        self.page.destroy()
        self.page = tk.Frame(self.root, bg="#f4f6fb")
        self.page.pack(fill="both", expand=True)

        header = tk.Frame(self.page, bg="#5b2fd4", height=96)
        header.pack(fill="x")
        header.pack_propagate(False)
        tk.Label(header, text="66AI 图像工作室", font=("Microsoft YaHei UI", 20, "bold"),
                 bg="#5b2fd4", fg="white").pack(pady=(20, 0))
        until = (self.user or {}).get("sub_until") or ""
        sub = "for GIMP 3.x   ·   AI 生图 / 局部重绘 / 抠图 / 对话操控"
        if until:
            sub = f"已登录: {self.user.get('username')}   ·   套餐有效期至 {until}"
        tk.Label(header, text=sub, font=("Microsoft YaHei UI", 10), bg="#5b2fd4",
                 fg="#d8ccff").pack()

        body = tk.Frame(self.page, bg="#f4f6fb")
        body.pack(fill="both", expand=True)

        tk.Label(body, text="检测到以下 GIMP 用户配置目录:", bg="#f4f6fb",
                 fg="#333", font=("Microsoft YaHei UI", 10)).pack(anchor="w", pady=(16, 4), padx=22)

        card = tk.Frame(body, bg="white", highlightthickness=1, highlightbackground="#ddd5f7")
        card.pack(fill="x", padx=22)
        if not self.targets:
            tk.Label(card, text="未检测到 GIMP 3, 请先安装 GIMP 3.x 后重新运行本安装器。\n"
                                "(winget install GIMP.GIMP  或到 gimp.org 下载)",
                     bg="white", fg="#a33", font=("Microsoft YaHei UI", 10),
                     justify="left").pack(padx=16, pady=14, anchor="w")
        for label, plugdir, ok in self.targets:
            state = "normal" if ok else "disabled"
            rb = tk.Radiobutton(card, text=f"GIMP {label}", variable=self.selected,
                                value=plugdir, state=state,
                                bg="white", fg="#222" if ok else "#999",
                                font=("Microsoft YaHei UI", 10, "bold" if ok else "normal"),
                                activebackground="white", selectcolor="white", cursor="hand2")
            rb.pack(anchor="w", padx=16, pady=(8, 0))
            tk.Label(card, text=plugdir, bg="white", fg="#777",
                     font=("Consolas", 8), wraplength=440, justify="left").pack(anchor="w", padx=34)

        self.status = tk.Label(body, text="", bg="#f4f6fb", fg="#0a7d33",
                               font=("Microsoft YaHei UI", 10, "bold"), wraplength=470,
                               justify="left")
        self.status.pack(pady=(10, 2), padx=22)
        self.refresh_state()

        btns = tk.Frame(body, bg="#f4f6fb")
        btns.pack(pady=(8, 4), padx=22)
        self.btn_install = tk.Button(btns, text="  一键安装  ", command=self.install,
                                     bg="#5b2fd4", fg="white", relief="flat",
                                     font=("Microsoft YaHei UI", 11, "bold"),
                                     cursor="hand2", padx=18, pady=6)
        self.btn_install.pack(side="left", padx=(0, 12))
        tk.Button(btns, text="卸载", command=self.uninstall,
                  bg="white", fg="#666", relief="flat", font=("Microsoft YaHei UI", 10),
                  cursor="hand2", padx=14, pady=6,
                  highlightthickness=1, highlightbackground="#ccc").pack(side="left")

        tk.Label(body, text=f"版本 {APP_VERSION} · 仅向 GIMP 用户插件目录写入文件, 不修改 GIMP 程序本身",
                 bg="#f4f6fb", fg="#999", font=("Microsoft YaHei UI", 8)).pack(pady=(6, 14), padx=22)

        footer = tk.Frame(self.page, bg="#ece7fb", height=44)
        footer.pack(fill="x")
        tk.Label(footer, text="安装后重启 GIMP, 菜单位置:\n"
                              "滤镜 → 66AI → AI 对话助手(悬浮球) / AI 生成图像 / AI 局部重绘(选区) / AI 浮动面板",
                 bg="#ece7fb", fg="#4a3b8c", font=("Microsoft YaHei UI", 8),
                 justify="left").pack(pady=6)
        for label, plugdir, ok in self.targets:
            if ok:
                self.selected.set(plugdir)
                break
        self._center()

    def refresh_state(self):
        plugdir = self.selected.get() if hasattr(self, "selected") else ""
        if plugdir and is_installed(plugdir):
            self.status.config(text="✓ 已安装 (重复安装会覆盖更新)", fg="#0a7d33")
            self.btn_install.config(text="  重新安装 / 更新  ")
        else:
            self.status.config(text="")
            self.btn_install.config(text="  一键安装  ")

    def install(self):
        plugdir = self.selected.get()
        if not plugdir:
            messagebox.showwarning(APP_NAME, "请先选择一个 GIMP 3 插件目录。")
            return
        if gimp_running():
            if not messagebox.askyesno(APP_NAME,
                    "检测到 GIMP 正在运行。\n现在安装需要稍后重启 GIMP 才能生效, 是否继续?"):
                return
        try:
            dest = os.path.join(plugdir, PLUGIN_DIR_NAME)
            os.makedirs(dest, exist_ok=True)
            copied = []
            for name in PLUGIN_FILES:
                src = resource_path(name)
                if not os.path.isfile(src):
                    raise FileNotFoundError(f"安装包缺少 {name}")
                shutil.copy2(src, os.path.join(dest, name))
                copied.append(name)
            # 写统一账号到 GIMP 配置, 供插件运行时校验
            try:
                conf = gimp_conf_path(plugdir)
                os.makedirs(os.path.dirname(conf), exist_ok=True)
                lines = []
                if os.path.isfile(conf):
                    with open(conf, "r", encoding="utf-8") as f:
                        raw = f.read()
                    # 去掉旧 [account] 段
                    out, skip = [], False
                    for ln in raw.splitlines():
                        if ln.strip().lower() == "[account]":
                            skip = True
                            continue
                        if skip and ln.strip().startswith("["):
                            skip = False
                        if not skip:
                            out.append(ln)
                    lines = out
                lines += ["[account]",
                          f"username={self.user.get('username', '')}",
                          f"password={self.e_pass.get()[:64]}",
                          f"sub_until={self.user.get('sub_until', '')}"]
                with open(conf, "w", encoding="utf-8") as f:
                    f.write("\n".join(lines).strip() + "\n")
            except Exception:
                pass  # 配置写入失败不阻断安装 (插件里可手动登录)
            self.status.config(
                text=f"✓ 安装成功! 已写入 {len(copied)} 个文件 + 账号配置\n"
                     f"请重启 GIMP, 在「滤镜 → 66AI」菜单中使用。",
                fg="#0a7d33")
            messagebox.showinfo(APP_NAME,
                "安装成功!\n\n请完全退出并重新打开 GIMP, 然后在菜单:\n"
                "滤镜 → 66AI → AI 对话助手(悬浮球) / AI 生成图像 / AI 局部重绘(选区)")
        except Exception as e:
            self.status.config(text="✗ 安装失败: " + str(e), fg="#c22")
            messagebox.showerror(APP_NAME, "安装失败:\n" + str(e))
        self.refresh_state()

    def uninstall(self):
        plugdir = self.selected.get()
        if not plugdir:
            return
        dest = os.path.join(plugdir, PLUGIN_DIR_NAME)
        if not os.path.isdir(dest):
            messagebox.showinfo(APP_NAME, "该目录下未安装本插件。")
            return
        if not messagebox.askyesno(APP_NAME, f"确定卸载?\n\n{dest}"):
            return
        try:
            shutil.rmtree(dest)
            self.status.config(text="✓ 已卸载。重启 GIMP 后菜单消失。", fg="#0a7d33")
        except Exception as e:
            self.status.config(text="✗ 卸载失败: " + str(e), fg="#c22")
            messagebox.showerror(APP_NAME, "卸载失败:\n" + str(e))
        self.refresh_state()


def main():
    root = tk.Tk()
    InstallerApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()
