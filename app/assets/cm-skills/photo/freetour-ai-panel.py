#!/usr/bin/env python3
# -*- coding: utf-8 -*-
#
# FreeTour AI 浮动面板 for GIMP 3.x (66AI Image Studio)
# 菜单: 滤镜 -> FreeTour AI -> AI 浮动面板
#
# 常驻非模态浮窗: 文生图 / 选区局部重绘, 生成结果直接插入画布。
# 网络请求在工作线程执行, UI 与 GIMP 操作在主线程, 不卡界面。
# 注: GIMP 3.0/3.2 发行版基于 GTK3 (3.3 开发版才是 GTK4), 本文件用 GTK3 API。
#
# GNU GPL v3 或更高版本。

import gi
gi.require_version('Gimp', '3.0')
from gi.repository import Gimp
gi.require_version('GimpUi', '3.0')
from gi.repository import GimpUi
gi.require_version('Gegl', '0.4')
from gi.repository import Gegl
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk
from gi.repository import GLib
from gi.repository import Gio

import base64
import json
import os
import ssl
import sys
import tempfile
import threading
import time
import urllib.request
import urllib.error
import uuid

API_BASE_DEFAULT = 'https://api2.66ai.biz'
MODEL_DEFAULT = 'chatgpt-image2.5'


# --------------------------------------------------------------------------
# 配置 (与主插件共用 freetour-ai.conf)
# --------------------------------------------------------------------------

def conf_path():
    return os.path.join(Gimp.directory(), 'freetour-ai.conf')


def load_conf():
    cfg = {'base_url': API_BASE_DEFAULT, 'api_key': '',
           'model': MODEL_DEFAULT, 'timeout': 300, 'insecure': 0}
    p = conf_path()
    if os.path.isfile(p):
        kf = GLib.KeyFile()
        try:
            kf.load_from_file(p, GLib.KeyFileFlags.NONE)
            for k in ('base_url', 'api_key', 'model'):
                try:
                    v = kf.get_string('api', k)
                    if v:
                        cfg[k] = v
                except GLib.Error:
                    pass
            for k in ('timeout', 'insecure'):
                try:
                    cfg[k] = kf.get_integer('api', k)
                except GLib.Error:
                    pass
        except GLib.Error:
            pass
    return cfg


def save_conf_key(api_key):
    p = conf_path()
    kf = GLib.KeyFile()
    if os.path.isfile(p):
        try:
            kf.load_from_file(p, GLib.KeyFileFlags.NONE)
        except GLib.Error:
            pass
    kf.set_string('api', 'api_key', api_key)
    try:
        kf.save_to_file(p)
    except GLib.Error:
        pass


# --------------------------------------------------------------------------
# HTTP (线程内执行, 不得触碰 GTK/GIMP)
# --------------------------------------------------------------------------

def _opener(insecure):
    if insecure:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return urllib.request.build_opener(
            urllib.request.HTTPSHandler(context=ctx))
    return urllib.request.build_opener()


def api_post_json(cfg, api_key, path, payload):
    url = cfg['base_url'].rstrip('/') + path
    req = urllib.request.Request(
        url, data=json.dumps(payload).encode('utf-8'), method='POST')
    req.add_header('Authorization', 'Bearer ' + api_key)
    req.add_header('Content-Type', 'application/json')
    return _do(req, cfg)


def api_post_multipart(cfg, api_key, path, fields,
                       file_field, file_name, file_bytes):
    boundary = '----FreeTourAI' + uuid.uuid4().hex
    parts = []
    for k, v in fields.items():
        parts.append(('--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n'
                      % (boundary, k, v)).encode('utf-8'))
    parts.append(('--%s\r\nContent-Disposition: form-data; name="%s"; filename="%s"\r\n'
                  'Content-Type: image/png\r\n\r\n'
                  % (boundary, file_field, file_name)).encode('utf-8'))
    parts.append(file_bytes)
    parts.append(('\r\n--%s--\r\n' % boundary).encode('utf-8'))
    req = urllib.request.Request(
        cfg['base_url'].rstrip('/') + path, data=b''.join(parts),
        method='POST')
    req.add_header('Authorization', 'Bearer ' + api_key)
    req.add_header('Content-Type', 'multipart/form-data; boundary=' + boundary)
    return _do(req, cfg)


def _do(req, cfg):
    try:
        with _opener(cfg['insecure']).open(req, timeout=cfg['timeout']) as r:
            return json.loads(r.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        detail = ''
        try:
            detail = e.read().decode('utf-8', 'replace')
            j = json.loads(detail)
            m = (j.get('error') or {}).get('message')
            if m:
                detail = m
        except Exception:
            pass
        raise RuntimeError('HTTP %s: %s' % (e.code, detail or e.reason))
    except urllib.error.URLError as e:
        raise RuntimeError('网络失败: %s' % e.reason)


def extract_images(resp, cfg):
    out = []
    for item in (resp.get('data') or []):
        if not isinstance(item, dict):
            continue
        b64 = item.get('b64_json')
        if b64:
            try:
                out.append(base64.b64decode(b64))
            except Exception:
                pass
        elif item.get('url'):
            with _opener(cfg['insecure']).open(item['url'],
                                               timeout=cfg['timeout']) as r:
                out.append(r.read())
    if not out:
        raise RuntimeError('响应中没有图像数据')
    return out


# --------------------------------------------------------------------------
# 浮动面板 (GTK3)
# --------------------------------------------------------------------------

class AIPanel:
    def __init__(self, image):
        self.image = image
        self.busy = False
        self.build_ui()

    def build_ui(self):
        self.win = GimpUi.Dialog()
        self.win.set_title('66AI 图像工作室 · AI 绘画面板')
        self.win.set_default_size(400, 580)
        self.win.set_resizable(True)

        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
        box.set_border_width(12)
        self.win.get_content_area().pack_start(box, True, True, 0)

        row1 = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        box.pack_start(row1, False, False, 0)
        row1.pack_start(Gtk.Label(label='模式:'), False, False, 0)
        self.mode = Gtk.ComboBoxText()
        for t in ('文生图 (新图层)', '局部重绘 (当前选区)'):
            self.mode.append_text(t)
        self.mode.set_active(0)
        row1.pack_start(self.mode, False, False, 0)
        row1.pack_start(Gtk.Label(label='  价格:'), False, False, 0)
        self.quality = Gtk.ComboBoxText()
        for t in ('统一 0.05 元/张 (512x288)',):
            self.quality.append_text(t)
        self.quality.set_active(0)
        row1.pack_start(self.quality, False, False, 0)

        row2 = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        box.pack_start(row2, False, False, 0)
        row2.pack_start(Gtk.Label(label='Key:'), False, False, 0)
        self.key_entry = Gtk.Entry()
        self.key_entry.set_placeholder_text('api2.66ai.biz 的 API Key')
        row2.pack_start(self.key_entry, True, True, 0)
        self.key_entry.set_text(load_conf()['api_key'])

        box.pack_start(Gtk.Label(label='提示词 (描述要生成的画面 / 选区内要改成什么):',
                                 xalign=0), False, False, 0)

        pscroll = Gtk.ScrolledWindow()
        pscroll.set_size_request(-1, 100)
        pscroll.set_policy(Gtk.PolicyType.AUTOMATIC, Gtk.PolicyType.AUTOMATIC)
        pscroll.set_shadow_type(Gtk.ShadowType.IN)
        self.prompt = Gtk.TextView(wrap_mode=Gtk.WrapMode.WORD_CHAR)
        pscroll.add(self.prompt)
        box.pack_start(pscroll, False, False, 0)

        self.go = Gtk.Button(label='⚡ 生成 (结果插入画布)')
        box.pack_start(self.go, False, False, 0)
        self.go.connect('clicked', self.on_generate)

        self.status = Gtk.Label(label='就绪。', xalign=0)
        self.status.set_line_wrap(True)
        box.pack_start(self.status, False, False, 0)

        box.pack_start(Gtk.Label(label='历史记录:', xalign=0), False, False, 0)
        hscroll = Gtk.ScrolledWindow()
        hscroll.set_policy(Gtk.PolicyType.AUTOMATIC, Gtk.PolicyType.AUTOMATIC)
        hscroll.set_shadow_type(Gtk.ShadowType.IN)
        self.history = Gtk.TextView(wrap_mode=Gtk.WrapMode.WORD_CHAR,
                                    editable=False)
        hscroll.add(self.history)
        box.pack_start(hscroll, True, True, 0)

        self.win.connect('delete-event', self.on_close)

    def log(self, msg):
        buf = self.history.get_buffer()
        buf.insert(buf.get_end_iter(),
                   time.strftime('[%H:%M:%S] ') + msg + '\n')

    def on_close(self, *a):
        Gtk.main_quit()
        return False

    def on_generate(self, btn):
        if self.busy:
            return
        api_key = self.key_entry.get_text().strip()
        if not api_key:
            self.status.set_text('请先填写 API Key (自动记住)。')
            return
        save_conf_key(api_key)

        buf = self.prompt.get_buffer()
        prompt = buf.get_text(buf.get_start_iter(), buf.get_end_iter(),
                              False).strip()
        if not prompt:
            self.status.set_text('请输入提示词。')
            return

        quality = 'medium'  # 统一价, 旧画质档已下线
        mode = self.mode.get_active()
        cfg = load_conf()

        ref_bytes = None
        sel = None
        if mode == 1:
            try:
                ref_bytes, sel = self.export_selection()
            except Exception as e:
                self.status.set_text('导出选区失败: %s' % e)
                return

        self.busy = True
        self.go.set_sensitive(False)
        self.status.set_text('生成中… (xhigh 大图约 30~90 秒)')

        t = threading.Thread(target=self.worker,
                             args=(cfg, api_key, prompt, quality,
                                   mode, ref_bytes, sel))
        t.daemon = True
        t.start()

    def export_selection(self):
        image = self.image
        if Gimp.Selection.is_empty(image):
            raise RuntimeError('请先在画布上框选要重绘的区域')
        drawables = image.get_selected_drawables()
        if not drawables:
            raise RuntimeError('没有选中图层')
        ok, x, y, w, h = drawables[0].mask_intersect()
        if not ok or w <= 0 or h <= 0:
            raise RuntimeError('无法获取选区范围')
        dup = image.duplicate()
        if not (x == 0 and y == 0
                and w == image.get_width() and h == image.get_height()):
            dup.crop(w, h, x, y)
        dup.flatten()
        tmpdir = tempfile.mkdtemp(prefix='freetour-ai-')
        ref = os.path.join(tmpdir, 'ref-%s.png' % uuid.uuid4().hex)
        Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, dup,
                       Gio.File.new_for_path(ref), None)
        with open(ref, 'rb') as f:
            return f.read(), (x, y, w, h)

    def worker(self, cfg, api_key, prompt, quality, mode, ref_bytes, sel):
        try:
            if mode == 0:
                resp = api_post_json(cfg, api_key, '/v1/images/generations',
                                     {'model': cfg['model'], 'prompt': prompt,
                                      'n': 1, 'quality': quality,
                                      'output_format': 'png'})
            else:
                resp = api_post_multipart(
                    cfg, api_key, '/v1/images/edits',
                    {'model': cfg['model'], 'prompt': prompt, 'n': '1',
                     'quality': quality, 'output_format': 'png'},
                    'image', 'reference.png', ref_bytes)
            blobs = extract_images(resp, cfg)
            GLib.idle_add(self.done, blobs, sel, None)
        except Exception as e:
            GLib.idle_add(self.done, None, sel, str(e))

    def done(self, blobs, sel, err):
        self.busy = False
        self.go.set_sensitive(True)
        if err:
            self.status.set_text('失败: ' + err)
            self.log('失败: ' + err)
            return False
        try:
            inserted = self.insert_layers(blobs, sel)
            buf = self.prompt.get_buffer()
            p = buf.get_text(buf.get_start_iter(), buf.get_end_iter(),
                             False).strip()
            self.log('%s → 已插入 %d 个图层' % (p[:40], inserted))
            self.status.set_text('完成! 已插入 %d 个图层。' % inserted)
        except Exception as e:
            self.status.set_text('插入图层失败: %s' % e)
        return False

    def insert_layers(self, blobs, sel):
        image = self.image
        n = 0
        image.undo_group_start()
        try:
            for i, blob in enumerate(blobs):
                tmpdir = tempfile.mkdtemp(prefix='freetour-ai-')
                path = os.path.join(tmpdir, 'r-%d-%s.png' % (i, uuid.uuid4().hex))
                with open(path, 'wb') as f:
                    f.write(blob)
                layer = Gimp.file_load_layer(
                    Gimp.RunMode.NONINTERACTIVE, image,
                    Gio.File.new_for_path(path))
                image.insert_layer(layer, None, 0)
                if sel:
                    x, y, w, h = sel
                    if layer.get_width() != w or layer.get_height() != h:
                        layer.scale(w, h, False)
                    layer.set_offsets(x, y)
                else:
                    lw, lh = layer.get_width(), layer.get_height()
                    layer.set_offsets((image.get_width() - lw) // 2,
                                      (image.get_height() - lh) // 2)
                n += 1
            Gimp.displays_flush()
        finally:
            image.undo_group_end()
        return n


# --------------------------------------------------------------------------
# 插件注册
# --------------------------------------------------------------------------

def run_panel(procedure, run_mode, image, drawables, config, data):
    try:
        GimpUi.init('freetour-ai')
        panel = AIPanel(image)
        panel.win.show_all()
        Gtk.main()
        return procedure.new_return_values(Gimp.PDBStatusType.SUCCESS,
                                           GLib.Error())
    except Exception as e:
        Gimp.message('66AI 浮动面板错误: ' + str(e))
        return procedure.new_return_values(Gimp.PDBStatusType.EXECUTION_ERROR,
                                           GLib.Error())


class FreeTourAIPanel(Gimp.PlugIn):
    def do_query_procedures(self):
        return ['freetour-ai-panel']

    def do_create_procedure(self, name):
        Gegl.init(None)
        procedure = Gimp.ImageProcedure.new(self, name,
                                            Gimp.PDBProcType.PLUGIN,
                                            run_panel, None)
        procedure.set_documentation(
            '66AI 浮动 AI 绘画面板',
            '常驻浮窗: 文生图 / 选区局部重绘, 生成结果直接插入画布。',
            name)
        procedure.set_menu_label('AI 浮动面板...')
        procedure.add_menu_path('<Image>/Filters/FreeTour AI')
        procedure.set_image_types('RGB*, GRAY*')
        procedure.set_sensitivity_mask(
            Gimp.ProcedureSensitivityMask.DRAWABLE |
            Gimp.ProcedureSensitivityMask.DRAWABLES)
        procedure.set_attribution('FreeTour', 'FreeTour', '2026')
        return procedure


Gimp.main(FreeTourAIPanel.__gtype__, sys.argv)
