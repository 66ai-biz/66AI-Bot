#!/usr/bin/env python3
# -*- coding: utf-8 -*-
#
# 66AI 图像工作室 for GIMP 3.x
# 接入 api2.66ai.biz 生图 API（OpenAI GPT-Image 兼容接口）
#
# 功能 (菜单: 滤镜 -> 66AI):
#   AI 对话助手(悬浮球)...   屏幕悬浮 AI 圆球, 点击打开聊天对话,
#                            直接说话即可生成/局部重绘 (推荐入口)
#   AI 生成图像...           (文生图, /v1/images/generations)
#   AI 局部重绘(选区)...     (图生图/局部重绘, /v1/images/edits)
#   AI 浮动面板...           (表单式浮窗, 旧入口保留)
#
# API Key 保存在 GIMP 用户目录下的 freetour-ai.conf
# (悬浮球对话里直接发 sk- 开头的 Key 即自动记住)。
#
# 本程序为自由软件，遵循 GNU GPL v3 或更高版本。

import gi
gi.require_version('Gimp', '3.0')
from gi.repository import Gimp
gi.require_version('GimpUi', '3.0')
from gi.repository import GimpUi
gi.require_version('Gegl', '0.4')
from gi.repository import Gegl
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk
from gi.repository import Gdk
from gi.repository import GObject
from gi.repository import GLib
from gi.repository import Gio

try:
    import cairo
except ImportError:
    cairo = None

import base64
import json
import math
import os
import re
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
LLM_MODEL_DEFAULT = 'glm-5.3-flash'
PLUGIN_HELP_ID = 'freetour-ai'


# --------------------------------------------------------------------------
# 配置 (GIMP 用户目录下 freetour-ai.conf, keyfile 格式)
# --------------------------------------------------------------------------

def conf_path():
    return os.path.join(Gimp.directory(), 'freetour-ai.conf')


def load_conf():
    cfg = {
        'base_url': API_BASE_DEFAULT,
        'api_key': '',
        'model': MODEL_DEFAULT,
        'llm_model': LLM_MODEL_DEFAULT,
        'timeout': 300,
        'insecure': 0,
    }
    path = conf_path()
    if os.path.isfile(path):
        kf = GLib.KeyFile()
        try:
            kf.load_from_file(path, GLib.KeyFileFlags.NONE)
            for key in ('base_url', 'api_key', 'model', 'llm_model'):
                try:
                    val = kf.get_string('api', key)
                    if val:
                        cfg[key] = val
                except GLib.Error:
                    pass
            for key in ('timeout', 'insecure'):
                try:
                    cfg[key] = kf.get_integer('api', key)
                except GLib.Error:
                    pass
        except GLib.Error:
            pass
    return cfg


def save_conf_key(api_key):
    path = conf_path()
    kf = GLib.KeyFile()
    if os.path.isfile(path):
        try:
            kf.load_from_file(path, GLib.KeyFileFlags.NONE)
        except GLib.Error:
            pass
    kf.set_string('api', 'api_key', api_key)
    try:
        kf.save_to_file(path)
    except GLib.Error as e:
        Gimp.message('66AI: 保存 API Key 失败: ' + str(e))


# --------------------------------------------------------------------------
# 会员校验 (2026-10-30): 全能捆绑/图像工作室包月用户可用, 统一账号体系 cm.66ai.biz
# --------------------------------------------------------------------------

AUTH_API = 'https://cm.66ai.biz/api/gimp/login'
PAY_URL = 'https://cm.66ai.biz/pay'
_SUB_CACHE = {'ok': False, 'ts': 0.0, 'username': ''}


def load_account(cfg=None):
    """从 conf [account] 段读统一账号 (安装包写入)"""
    path = conf_path()
    acct = {'username': '', 'password': ''}
    if os.path.isfile(path):
        kf = GLib.KeyFile()
        try:
            kf.load_from_file(path, GLib.KeyFileFlags.NONE)
            for k in ('username', 'password'):
                try:
                    acct[k] = (kf.get_string('account', k) or '').strip()
                except GLib.Error:
                    pass
        except GLib.Error:
            pass
    return acct


def save_account(username, password):
    """保存统一账号 (悬浮球对话里也可登录)"""
    path = conf_path()
    kf = GLib.KeyFile()
    if os.path.isfile(path):
        try:
            kf.load_from_file(path, GLib.KeyFileFlags.NONE)
        except GLib.Error:
            pass
    kf.set_string('account', 'username', username[:64])
    kf.set_string('account', 'password', password[:64])
    try:
        kf.save_to_file(path)
    except GLib.Error as e:
        dbg_log('66AI: 保存账号失败: ' + str(e))


def sub_check(force=False):
    """校验统一账号的全能捆绑/图像工作室订阅。返回 (ok, msg)。
    成功结果缓存 10 分钟; 未开通/账密错误不缓存, 每次都拦。"""
    now = time.time()
    if not force and _SUB_CACHE['ok'] and now - _SUB_CACHE['ts'] < 600:
        return True, ''
    acct = load_account()
    if not acct['username'] or not acct['password']:
        return False, ('尚未登录 66AI 统一账号。请重新运行 66AI-GIMP-Setup.exe 安装包登录。\n'
                       '本插件仅限已开通「全能捆绑 ¥98/月 · 全软件通用」的账号使用。\n'
                       '注册 / 开通: https://cm.66ai.biz/pay')
    try:
        import socket as _socket
        payload = json.dumps({'username': acct['username'], 'password': acct['password'],
                              'hostname': _socket.gethostname(),
                              'device_id': 'gimp-plugin'}).encode('utf-8')
        req = urllib.request.Request(AUTH_API, data=payload, method='POST',
                                     headers={'Content-Type': 'application/json',
                                              'User-Agent': '66AI-GIMP-Plugin'})
        ctx = ssl.create_default_context()
        try:
            if load_conf().get('insecure'):
                ctx.check_hostname = False
                ctx.verify_mode = ssl.CERT_NONE
        except Exception:
            pass
        with urllib.request.urlopen(req, timeout=12, context=ctx) as resp:
            data = json.loads(resp.read().decode('utf-8', 'replace'))
    except Exception as e:
        return False, ('会员校验失败(网络): %s\n'
                       '请检查网络后重试; 账号管理: https://cm.66ai.biz' % e)
    if not data.get('ok'):
        return False, ('统一账号校验未通过: %s\n'
                       '请重新运行安装包登录, 或到 https://cm.66ai.biz/pay 检查账号'
                       % (data.get('error') or '未知错误'))
    if not data.get('sub_active'):
        until = data.get('sub_until') or '未开通'
        return False, ('「全能捆绑 ¥98/月 · 全软件通用」未生效 (状态: %s)。\n'
                       '本插件仅限包月套餐用户使用。\n'
                       '请到充值中心开通: https://cm.66ai.biz/pay' % until)
    _SUB_CACHE.update({'ok': True, 'ts': now, 'username': data.get('username', '')})
    return True, ''


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

def _opener(insecure):
    if insecure:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return urllib.request.build_opener(
            urllib.request.HTTPSHandler(context=ctx))
    return urllib.request.build_opener()


def dbg_log(msg):
    """调试日志: GIMP 用户目录/freetour-ai.log (排查浏览器弹窗/工具调用用)。"""
    try:
        path = os.path.join(Gimp.directory(), 'freetour-ai.log')
        with open(path, 'a', encoding='utf-8') as f:
            f.write(time.strftime('[%Y-%m-%d %H:%M:%S] ') + msg + '\n')
    except Exception:
        pass


def _resp_brief(resp):
    """响应摘要: 只取关键字段, 不打印 base64 图片数据。"""
    try:
        if not isinstance(resp, dict):
            return str(resp)[:200]
        out = {'keys': list(resp.keys())}
        ch = resp.get('choices')
        if ch:
            m = (ch[0] or {}).get('message') or {}
            out['reply'] = (m.get('content') or '')[:300]
            out['tools'] = [(tc.get('function') or {}).get('name')
                            for tc in (m.get('tool_calls') or [])]
        data = resp.get('data')
        if data:
            out['data0'] = {k: (str(v)[:40] + '...' if len(str(v)) > 40 else v)
                            for k, v in (data[0] or {}).items()}
        err = resp.get('error')
        if err:
            out['error'] = err
        return json.dumps(out, ensure_ascii=False, default=str)[:700]
    except Exception:
        return '<unprintable>'


def _do_request(req, timeout, opener):
    t0 = time.time()
    url = getattr(req, 'full_url', '?')
    try:
        pd = json.loads((getattr(req, 'data', b'') or b'{}')
                        .decode('utf-8', 'replace'))
        brief = {k: (str(v)[:60] + '...' if len(str(v)) > 60 else v)
                 for k, v in pd.items()}
        dbg_log('>>> POST %s payload=%s' % (
            url, json.dumps(brief, ensure_ascii=False, default=str)[:500]))
    except Exception:
        dbg_log('>>> POST %s payload=<%d bytes binary>' % (
            url, len(getattr(req, 'data', b'') or b'')))
    try:
        with opener.open(req, timeout=timeout) as resp:
            body = resp.read()
    except urllib.error.HTTPError as e:
        detail = ''
        try:
            detail = e.read().decode('utf-8', 'replace')
            j = json.loads(detail)
            msg = (j.get('error') or {}).get('message')
            if msg:
                detail = msg
        except Exception:
            pass
        dbg_log('<<< HTTP %s %s (%.1fs) %s' % (
            e.code, url, time.time() - t0, detail[:300]))
        raise RuntimeError('HTTP %s: %s' % (e.code, detail or e.reason))
    except urllib.error.URLError as e:
        dbg_log('<<< URLError %s %s' % (url, e.reason))
        raise RuntimeError('网络请求失败: %s (检查网络/代理, 或在配置中设 insecure=1)' % e.reason)
    try:
        resp = json.loads(body.decode('utf-8'))
    except Exception:
        dbg_log('<<< BAD JSON %s %.1fs %dB' % (
            url, time.time() - t0, len(body)))
        raise RuntimeError('API 返回了无法解析的内容')
    dbg_log('<<< 200 %s %.1fs %dB %s' % (
        url, time.time() - t0, len(body), _resp_brief(resp)))
    return resp


def api_post_json(cfg, api_key, path, payload):
    url = cfg['base_url'].rstrip('/') + path
    data = json.dumps(payload).encode('utf-8')
    req = urllib.request.Request(url, data=data, method='POST')
    req.add_header('Authorization', 'Bearer ' + api_key)
    req.add_header('Content-Type', 'application/json')
    return _do_request(req, cfg['timeout'], _opener(cfg['insecure']))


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
    body = b''.join(parts)
    url = cfg['base_url'].rstrip('/') + path
    req = urllib.request.Request(url, data=body, method='POST')
    req.add_header('Authorization', 'Bearer ' + api_key)
    req.add_header('Content-Type', 'multipart/form-data; boundary=' + boundary)
    return _do_request(req, cfg['timeout'], _opener(cfg['insecure']))


def api_post_multipart_multi(cfg, api_key, path, fields, files):
    """files: [(field_name, filename, bytes), ...] 多参考图上传。"""
    boundary = '----FreeTourAI' + uuid.uuid4().hex
    parts = []
    for k, v in fields.items():
        parts.append(('--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n'
                      % (boundary, k, v)).encode('utf-8'))
    for field, name, data in files:
        parts.append(('--%s\r\nContent-Disposition: form-data; name="%s"; filename="%s"\r\n'
                      'Content-Type: image/png\r\n\r\n'
                      % (boundary, field, name)).encode('utf-8'))
        parts.append(data)
        parts.append(b'\r\n')
    parts.append(('--%s--\r\n' % boundary).encode('utf-8'))
    body = b''.join(parts)
    url = cfg['base_url'].rstrip('/') + path
    req = urllib.request.Request(url, data=body, method='POST')
    req.add_header('Authorization', 'Bearer ' + api_key)
    req.add_header('Content-Type', 'multipart/form-data; boundary=' + boundary)
    return _do_request(req, cfg['timeout'], _opener(cfg['insecure']))


def fetch_bytes(url, timeout, insecure):
    try:
        with _opener(insecure).open(url, timeout=timeout) as resp:
            return resp.read()
    except Exception as e:
        raise RuntimeError('下载生成结果失败: ' + str(e))


def extract_images(resp, cfg):
    data = resp.get('data') or []
    out = []
    for item in data:
        if not isinstance(item, dict):
            continue
        b64 = item.get('b64_json')
        if b64:
            try:
                out.append(base64.b64decode(b64))
            except Exception:
                pass
        elif item.get('url'):
            out.append(fetch_bytes(item['url'], cfg['timeout'], cfg['insecure']))
    if not out:
        raise RuntimeError('API 响应中没有图像数据: '
                           + json.dumps(resp, ensure_ascii=False)[:300])
    return out


# --------------------------------------------------------------------------
# 图层插入
# --------------------------------------------------------------------------

def insert_result_layers(image, blobs, offx, offy, fit_w, fit_h, centered):
    """把返回的图像逐张作为新图层插入。

    fit_w/fit_h 不为 None 时把图层缩放到该尺寸 (局部重绘贴回选区)。
    centered 为 True 时图层在画布上居中 (文生图)。
    """
    img_w = image.get_width()
    img_h = image.get_height()
    image.undo_group_start()
    try:
        for i, blob in enumerate(blobs):
            tmpdir = tempfile.mkdtemp(prefix='freetour-ai-')
            path = os.path.join(tmpdir, 'result-%d-%s.png' % (i, uuid.uuid4().hex))
            with open(path, 'wb') as f:
                f.write(blob)
            gfile = Gio.File.new_for_path(path)
            layer = Gimp.file_load_layer(Gimp.RunMode.NONINTERACTIVE,
                                         image, gfile)
            if fit_w is not None and (layer.get_width() != fit_w
                                      or layer.get_height() != fit_h):
                layer.scale(fit_w, fit_h, False)
            image.insert_layer(layer, None, 0)
            if fit_w is not None:
                layer.set_offsets(offx, offy)
            elif centered:
                lw = layer.get_width()
                lh = layer.get_height()
                layer.set_offsets((img_w - lw) // 2, (img_h - lh) // 2)
            else:
                layer.set_offsets(offx, offy)
        Gimp.displays_flush()
    finally:
        image.undo_group_end()


# --------------------------------------------------------------------------
# 参数/请求共用逻辑
# --------------------------------------------------------------------------

def resolve_key(cfg, config):
    api_key = (config.get_property('api-key') or '').strip()
    if api_key:
        save_conf_key(api_key)
        return api_key
    if cfg['api_key']:
        return cfg['api_key']
    raise RuntimeError(
        '未配置 API Key。请在 https://api2.66ai.biz/register 注册获取, '
        '在对话框的 "API Key" 一栏填入, 首次填写后会自动记住。')


def quality_choice():
    c = Gimp.Choice.new()
    c.add('medium', 0, '统一价 0.05 元/张 (交付 512x288)', '')
    return c


def size_choice():
    c = Gimp.Choice.new()
    c.add('512x288', 0, '512 x 288 (16:9 横版)', '')
    c.add('288x512', 1, '288 x 512 (9:16 竖版)', '')
    c.add('512x512', 2, '512 x 512 (1:1 方形)', '')
    c.add('288x384', 3, '288 x 384 (3:4 竖版)', '')
    c.add('384x288', 4, '384 x 288 (4:3 横版)', '')
    return c


def format_choice():
    c = Gimp.Choice.new()
    c.add('png', 0, 'PNG', '')
    c.add('jpeg', 1, 'JPEG', '')
    return c


def add_common_args(procedure, default_key):
    procedure.add_string_argument(
        'api-key', 'API Key',
        'api2.66ai.biz 的 API Key, 留空使用已保存的', default_key,
        GObject.ParamFlags.READWRITE)


def fail(procedure, msg):
    Gimp.message('66AI: ' + str(msg))
    return procedure.new_return_values(Gimp.PDBStatusType.EXECUTION_ERROR,
                                       GLib.Error())


# --------------------------------------------------------------------------
# 文生图: /v1/images/generations
# --------------------------------------------------------------------------

def run_generate(procedure, run_mode, image, drawables, config, data):
    cfg = load_conf()
    _ok, _msg = sub_check()
    if not _ok:
        return fail(procedure, _msg)
    try:
        if run_mode == Gimp.RunMode.INTERACTIVE:
            gi.require_version('GimpUi', '3.0')
            from gi.repository import GimpUi
            GimpUi.init(PLUGIN_HELP_ID)
            dialog = GimpUi.ProcedureDialog(procedure=procedure, config=config)
            dialog.fill(None)
            if not dialog.run():
                dialog.destroy()
                return procedure.new_return_values(Gimp.PDBStatusType.CANCEL,
                                                   GLib.Error())
            dialog.destroy()

        api_key = resolve_key(cfg, config)
        prompt = (config.get_property('prompt') or '').strip()
        if not prompt:
            raise RuntimeError('请先输入提示词 (Prompt)。')
        quality = config.get_property('quality')
        size = config.get_property('size')
        out_fmt = config.get_property('output-format')
        n = int(config.get_property('n'))

        payload = {
            'model': cfg['model'],
            'prompt': prompt,
            'n': n,
            'quality': 'medium',
            'output_format': out_fmt,
            'size': size if size in ('512x288', '288x512', '512x512', '384x288', '288x384') else '512x288',
        }

        Gimp.context_push()
        try:
            resp = api_post_json(cfg, api_key,
                                 '/v1/images/generations', payload)
            blobs = extract_images(resp, cfg)
            insert_result_layers(image, blobs, 0, 0, None, None, True)
        finally:
            Gimp.context_pop()

        return procedure.new_return_values(Gimp.PDBStatusType.SUCCESS,
                                           GLib.Error())
    except Exception as e:
        return fail(procedure, e)


# --------------------------------------------------------------------------
# 局部重绘 / 图生图: /v1/images/edits
# --------------------------------------------------------------------------

def run_inpaint(procedure, run_mode, image, drawables, config, data):
    cfg = load_conf()
    _ok, _msg = sub_check()
    if not _ok:
        return fail(procedure, _msg)
    try:
        if run_mode == Gimp.RunMode.INTERACTIVE:
            gi.require_version('GimpUi', '3.0')
            from gi.repository import GimpUi
            GimpUi.init(PLUGIN_HELP_ID)
            dialog = GimpUi.ProcedureDialog(procedure=procedure, config=config)
            dialog.fill(None)
            if not dialog.run():
                dialog.destroy()
                return procedure.new_return_values(Gimp.PDBStatusType.CANCEL,
                                                   GLib.Error())
            dialog.destroy()

        api_key = resolve_key(cfg, config)
        prompt = (config.get_property('prompt') or '').strip()
        if not prompt:
            raise RuntimeError('请先输入提示词 (描述选区内要生成/修改的内容)。')
        quality = config.get_property('quality')
        fit = bool(config.get_property('fit-selection'))

        # 选区: 有选区 -> 重绘选区; 无选区 -> 整图作为参考图 (图生图)
        if not Gimp.Selection.is_empty(image):
            ok, x, y, w, h = drawables[0].mask_intersect()
            if not ok or w <= 0 or h <= 0:
                raise RuntimeError('无法获取选区范围。')
        else:
            x, y, w, h = 0, 0, image.get_width(), image.get_height()

        # 复制 -> 裁剪到选区 -> 展平 -> 导出临时 PNG 作为参考图
        dup = image.duplicate()
        if not (x == 0 and y == 0 and w == image.get_width()
                and h == image.get_height()):
            dup.crop(w, h, x, y)
        dup.flatten()
        tmpdir = tempfile.mkdtemp(prefix='freetour-ai-')
        ref_path = os.path.join(tmpdir, 'reference-%s.png' % uuid.uuid4().hex)
        Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, dup,
                       Gio.File.new_for_path(ref_path), None)
        with open(ref_path, 'rb') as f:
            ref_bytes = f.read()

        fields = {
            'model': cfg['model'],
            'prompt': prompt,
            'n': '1',
            'quality': quality,
            'output_format': 'png',
        }

        Gimp.context_push()
        try:
            resp = api_post_multipart(cfg, api_key, '/v1/images/edits',
                                      fields, 'image', 'reference.png',
                                      ref_bytes)
            blobs = extract_images(resp, cfg)
            if fit:
                insert_result_layers(image, blobs, x, y, w, h, False)
            else:
                insert_result_layers(image, blobs, x, y, None, None, False)
        finally:
            Gimp.context_pop()

        return procedure.new_return_values(Gimp.PDBStatusType.SUCCESS,
                                           GLib.Error())
    except Exception as e:
        return fail(procedure, e)


# --------------------------------------------------------------------------
# 浮动面板 (常驻浮窗, GTK3; GIMP 3.0/3.2 发行版为 GTK3)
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

        quality = self.quality.get_active_text().split()[0]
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


def run_panel(procedure, run_mode, image, drawables, config, data):
    _ok, _msg = sub_check()
    if not _ok:
        return fail(procedure, _msg)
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


# --------------------------------------------------------------------------
# 66AI 悬浮助手: 悬浮 AI 圆球 + 聊天式对话窗口 (GTK3)
# --------------------------------------------------------------------------

CHAT_CSS = (b"""
.bubble { border-radius: 14px; padding: 8px 12px; }
.bubble-user { background: #1a73e8; border-radius: 14px 14px 3px 14px; }
.bubble-user label { color: #ffffff; }
.bubble-ai { background: #f1f3f4; border-radius: 14px 14px 14px 3px; }
.bubble-ai label { color: #202124; }
.gen-zone { border: 2px solid #8E2DE2; border-radius: 8px;
            background: rgba(142, 45, 226, 0.05); }
.ai-ball-btn {
  border-radius: 50px;
  background-image: linear-gradient(to bottom right, #7b2ff7, #1a73e8);
  color: white;
  font-size: 22px;
  font-weight: bold;
}
""")

_css_applied = False


def apply_chat_css():
    global _css_applied
    if _css_applied:
        return
    provider = Gtk.CssProvider()
    provider.load_from_data(CHAT_CSS)
    Gtk.StyleContext.add_provider_for_screen(
        Gdk.Screen.get_default(), provider,
        Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
    _css_applied = True


# --------------------------------------------------------------------------
# GLM 大脑: 工具定义 (OpenAI function calling 格式)
# --------------------------------------------------------------------------

LLM_TOOLS = [
    {'type': 'function', 'function': {
        'name': 'get_canvas_info',
        'description': '获取当前画布信息: 尺寸、图层列表、选区范围',
        'parameters': {'type': 'object', 'properties': {}, 'required': []}}},
    {'type': 'function', 'function': {
        'name': 'generate_image',
        'description': '调用生图引擎生成图像并作为新图层插入画布中央。用户想画/生成新图时用。',
        'parameters': {'type': 'object', 'properties': {
            'prompt': {'type': 'string', 'description': '画面描述, 中英文均可'},
            'quality': {'type': 'string', 'enum': ['medium'],
                        'description': '统一价 0.05 元/张, 恒用 medium'},
            'size': {'type': 'string',
                     'enum': ['512x288', '288x512', '512x512', '384x288', '288x384'],
                     'description': '画幅比例: 512x288=16:9(默认) / 288x512=9:16 / 512x512=1:1 / 288x384=3:4 / 384x288=4:3'},
        }, 'required': ['prompt']}}},
    {'type': 'function', 'function': {
        'name': 'inpaint_selection',
        'description': '生成式填充/局部重绘: 把画布上已有选区的内容替换成 prompt '
                       '描述的画面并自动贴回原位。用户想修改选区/局部/某块区域的画面'
                       '(如"把这里改成星空""这块换成草地")时必须调用本工具, '
                       '这是修改局部画面的唯一方式。画布上需已有选区。',
        'parameters': {'type': 'object', 'properties': {
            'prompt': {'type': 'string', 'description': '只写目标画面本身, '
                        '如"璀璨星空, 银河", 不要带"把这里改成"'},
            'quality': {'type': 'string', 'enum': ['medium']},
        }, 'required': ['prompt']}}},
    {'type': 'function', 'function': {
        'name': 'ai_cutout',
        'description': 'AI 智能抠图: 把当前图像发给生图引擎, 抠出指定主体并去掉背景'
                       '(透明背景), 结果作为新图层插入画布。用户想抠图/抠出某物体/'
                       '去背景时调用。',
        'parameters': {'type': 'object', 'properties': {
            'subject': {'type': 'string',
                        'description': '要抠出的主体, 如 猫/人物/商品; 不明确则填 画面主体'},
            'quality': {'type': 'string', 'enum': ['medium']},
        }, 'required': ['subject']}}},
    {'type': 'function', 'function': {
        'name': 'select_area',
        'description': '在画布上创建矩形选区(替换现有选区)',
        'parameters': {'type': 'object', 'properties': {
            'x': {'type': 'integer'}, 'y': {'type': 'integer'},
            'w': {'type': 'integer'}, 'h': {'type': 'integer'},
        }, 'required': ['x', 'y', 'w', 'h']}}},
    {'type': 'function', 'function': {
        'name': 'select_all', 'description': '全选画布',
        'parameters': {'type': 'object', 'properties': {}, 'required': []}}},
    {'type': 'function', 'function': {
        'name': 'select_none', 'description': '取消选区',
        'parameters': {'type': 'object', 'properties': {}, 'required': []}}},
    {'type': 'function', 'function': {
        'name': 'scale_image',
        'description': '缩放整幅图像到指定尺寸',
        'parameters': {'type': 'object', 'properties': {
            'width': {'type': 'integer'}, 'height': {'type': 'integer'},
        }, 'required': ['width', 'height']}}},
    {'type': 'function', 'function': {
        'name': 'crop_image',
        'description': '裁剪画布到指定区域',
        'parameters': {'type': 'object', 'properties': {
            'x': {'type': 'integer'}, 'y': {'type': 'integer'},
            'w': {'type': 'integer'}, 'h': {'type': 'integer'},
        }, 'required': ['x', 'y', 'w', 'h']}}},
    {'type': 'function', 'function': {
        'name': 'rotate_image', 'description': '旋转整幅图像',
        'parameters': {'type': 'object', 'properties': {
            'angle': {'type': 'integer', 'enum': [90, 180, 270],
                      'description': '顺时针角度'},
        }, 'required': ['angle']}}},
    {'type': 'function', 'function': {
        'name': 'flip_image', 'description': '翻转整幅图像',
        'parameters': {'type': 'object', 'properties': {
            'direction': {'type': 'string', 'enum': ['horizontal', 'vertical']},
        }, 'required': ['direction']}}},
    {'type': 'function', 'function': {
        'name': 'flatten_image', 'description': '把所有图层合并为一张背景图层',
        'parameters': {'type': 'object', 'properties': {}, 'required': []}}},
    {'type': 'function', 'function': {
        'name': 'desaturate_image', 'description': '把当前图层变成黑白(去色)',
        'parameters': {'type': 'object', 'properties': {}, 'required': []}}},
    {'type': 'function', 'function': {
        'name': 'invert_colors', 'description': '把当前图层颜色反相(负片效果)',
        'parameters': {'type': 'object', 'properties': {}, 'required': []}}},
    {'type': 'function', 'function': {
        'name': 'fill_selection',
        'description': '用纯色填充当前选区(无选区则填整个当前图层)',
        'parameters': {'type': 'object', 'properties': {
            'color': {'type': 'string', 'description': '颜色, 如 #FF6600 / red / 红'},
        }, 'required': ['color']}}},
    {'type': 'function', 'function': {
        'name': 'export_image',
        'description': '把当前图像导出为文件(按扩展名决定格式, 如 .png/.jpg)',
        'parameters': {'type': 'object', 'properties': {
            'path': {'type': 'string', 'description': '完整文件路径, 如 D:/out.png'},
        }, 'required': ['path']}}},
    # ---------- 选区进阶 ----------
    {'type': 'function', 'function': {
        'name': 'select_ellipse',
        'description': '椭圆选区(替换当前选区)。',
        'parameters': {'type': 'object', 'properties': {
            'x': {'type': 'integer'}, 'y': {'type': 'integer'},
            'w': {'type': 'integer'}, 'h': {'type': 'integer'},
        }, 'required': ['x', 'y', 'w', 'h']}}},
    {'type': 'function', 'function': {
        'name': 'select_by_color',
        'description': '魔棒选区: 以画布上 (x,y) 处的颜色取样, 选择相邻的相似区域。',
        'parameters': {'type': 'object', 'properties': {
            'x': {'type': 'integer'}, 'y': {'type': 'integer'},
            'threshold': {'type': 'integer', 'description': '容差 0-100, 默认 15'},
        }, 'required': ['x', 'y']}}},
    {'type': 'function', 'function': {
        'name': 'selection_feather',
        'description': '羽化当前选区(边缘柔化)。',
        'parameters': {'type': 'object', 'properties': {
            'radius': {'type': 'number', 'description': '羽化半径像素, 默认 10'},
        }, 'required': ['radius']}}},
    {'type': 'function', 'function': {
        'name': 'selection_grow',
        'description': '扩大当前选区。',
        'parameters': {'type': 'object', 'properties': {
            'steps': {'type': 'integer', 'description': '扩大像素数, 默认 5'},
        }, 'required': ['steps']}}},
    {'type': 'function', 'function': {
        'name': 'selection_shrink',
        'description': '收缩当前选区。',
        'parameters': {'type': 'object', 'properties': {
            'steps': {'type': 'integer', 'description': '收缩像素数, 默认 5'},
        }, 'required': ['steps']}}},
    {'type': 'function', 'function': {
        'name': 'selection_border',
        'description': '把选区变成边框(环带)选区。',
        'parameters': {'type': 'object', 'properties': {
            'radius': {'type': 'integer', 'description': '边框宽度像素, 默认 5'},
        }, 'required': ['radius']}}},
    {'type': 'function', 'function': {
        'name': 'selection_invert',
        'description': '反选(选中未选中的部分)。',
        'parameters': {'type': 'object', 'properties': {}}}},
    {'type': 'function', 'function': {
        'name': 'selection_move',
        'description': '平移当前选区(选框移动, 不动画面)。',
        'parameters': {'type': 'object', 'properties': {
            'offx': {'type': 'integer'}, 'offy': {'type': 'integer'},
        }, 'required': ['offx', 'offy']}}},
    # ---------- 颜色调整 ----------
    {'type': 'function', 'function': {
        'name': 'adjust_brightness_contrast',
        'description': '调整当前图层亮度/对比度, 值域 -100~100。',
        'parameters': {'type': 'object', 'properties': {
            'brightness': {'type': 'number'}, 'contrast': {'type': 'number'},
        }, 'required': ['brightness', 'contrast']}}},
    {'type': 'function', 'function': {
        'name': 'adjust_levels',
        'description': '色阶: 黑场/白场/伽马。black/white 输入 0-255, gamma 0.1-10(>1 变亮)。',
        'parameters': {'type': 'object', 'properties': {
            'black': {'type': 'number'}, 'white': {'type': 'number'},
            'gamma': {'type': 'number'},
        }, 'required': ['black', 'white', 'gamma']}}},
    {'type': 'function', 'function': {
        'name': 'auto_levels',
        'description': '自动色阶(一键拉满对比度/去灰)。',
        'parameters': {'type': 'object', 'properties': {}}}},
    {'type': 'function', 'function': {
        'name': 'adjust_curves',
        'description': '曲线调整(VALUE 通道样条)。points 是 0-1 坐标对数组, 如 [[0,0],[0.5,0.7],[1,1]]。',
        'parameters': {'type': 'object', 'properties': {
            'points': {'type': 'array', 'items': {'type': 'array',
                       'items': {'type': 'number'}}},
        }, 'required': ['points']}}},
    {'type': 'function', 'function': {
        'name': 'adjust_hue_saturation',
        'description': '色相/饱和度/明度: hue -180~180, saturation/lightness -100~100。',
        'parameters': {'type': 'object', 'properties': {
            'hue': {'type': 'number'}, 'saturation': {'type': 'number'},
            'lightness': {'type': 'number'},
        }, 'required': ['hue', 'saturation', 'lightness']}}},
    {'type': 'function', 'function': {
        'name': 'adjust_color_balance',
        'description': '色彩平衡: tone 选 shadows/midtones/highlights, 三轴 -100~100。',
        'parameters': {'type': 'object', 'properties': {
            'tone': {'type': 'string', 'enum': ['shadows', 'midtones', 'highlights']},
            'cyan_red': {'type': 'number'}, 'magenta_green': {'type': 'number'},
            'yellow_blue': {'type': 'number'},
        }, 'required': ['tone', 'cyan_red', 'magenta_green', 'yellow_blue']}}},
    {'type': 'function', 'function': {
        'name': 'adjust_threshold',
        'description': '阈值(黑白二值化), low/high 0-255。',
        'parameters': {'type': 'object', 'properties': {
            'low': {'type': 'number'}, 'high': {'type': 'number'},
        }, 'required': ['low', 'high']}}},
    {'type': 'function', 'function': {
        'name': 'adjust_posterize',
        'description': '色调分离(海报色), levels 2-255。',
        'parameters': {'type': 'object', 'properties': {
            'levels': {'type': 'integer'},
        }, 'required': ['levels']}}},
    {'type': 'function', 'function': {
        'name': 'gegl_filter',
        'description': '应用 GEGL 滤镜到当前图层。operation 如: gegl:gaussian-blur(高斯模糊, 属性 std-dev-x/std-dev-y), gegl:unsharp-mask(锐化, std-dev/scale), gegl:pixelize(马赛克, size-x/size-y), gegl:oilify(油画, mask-radius), gegl:noise-reduction(降噪), gegl:vignette(暗角), gegl:bloom(辉光)。props 是属性字典。',
        'parameters': {'type': 'object', 'properties': {
            'operation': {'type': 'string'},
            'props': {'type': 'object', 'description': '滤镜属性, 如 {"std-dev-x": 8, "std-dev-y": 8}'},
        }, 'required': ['operation']}}},
    # ---------- 图层与变换 ----------
    {'type': 'function', 'function': {
        'name': 'add_new_layer',
        'description': '新建透明图层并置顶。',
        'parameters': {'type': 'object', 'properties': {
            'name': {'type': 'string'},
            'width': {'type': 'integer', 'description': '默认画布宽'},
            'height': {'type': 'integer', 'description': '默认画布高'},
        }}}},
    {'type': 'function', 'function': {
        'name': 'duplicate_layer',
        'description': '复制当前图层。',
        'parameters': {'type': 'object', 'properties': {}}}},
    {'type': 'function', 'function': {
        'name': 'remove_layer',
        'description': '删除当前图层。',
        'parameters': {'type': 'object', 'properties': {}}}},
    {'type': 'function', 'function': {
        'name': 'rename_layer',
        'description': '重命名当前图层。',
        'parameters': {'type': 'object', 'properties': {
            'name': {'type': 'string'},
        }, 'required': ['name']}}},
    {'type': 'function', 'function': {
        'name': 'set_layer_opacity',
        'description': '设置当前图层不透明度 0-100。',
        'parameters': {'type': 'object', 'properties': {
            'opacity': {'type': 'number'},
        }, 'required': ['opacity']}}},
    {'type': 'function', 'function': {
        'name': 'set_layer_mode',
        'description': '设置当前图层混合模式: normal/multiply(正片叠底)/screen(滤色)/overlay(叠加)/soft-light/hard-light/darken/lighten/difference(差值)/addition/color-dodge/color-burn/dissolve/hue/saturation/color/luminosity 等。',
        'parameters': {'type': 'object', 'properties': {
            'mode': {'type': 'string'},
        }, 'required': ['mode']}}},
    {'type': 'function', 'function': {
        'name': 'reorder_layer',
        'description': '移动当前图层顺序: 0=最顶层, 越大越靠底。',
        'parameters': {'type': 'object', 'properties': {
            'position': {'type': 'integer'},
        }, 'required': ['position']}}},
    {'type': 'function', 'function': {
        'name': 'merge_visible_layers',
        'description': '合并所有可见图层为一张。',
        'parameters': {'type': 'object', 'properties': {}}}},
    {'type': 'function', 'function': {
        'name': 'resize_canvas',
        'description': '改画布尺寸(内容居中, 不缩放画面)。',
        'parameters': {'type': 'object', 'properties': {
            'width': {'type': 'integer'}, 'height': {'type': 'integer'},
        }, 'required': ['width', 'height']}}},
    {'type': 'function', 'function': {
        'name': 'rotate_any',
        'description': '任意角度旋转当前图层(角度可负), 如 15 / -30 / 45。',
        'parameters': {'type': 'object', 'properties': {
            'degrees': {'type': 'number'},
        }, 'required': ['degrees']}}},
    {'type': 'function', 'function': {
        'name': 'perspective_transform',
        'description': '对当前图层做透视变换, 依次为四角新坐标 x0,y0,x1,y1,x2,y2,x3,y3(左上/右上/右下/左下)。',
        'parameters': {'type': 'object', 'properties': {
            'x0': {'type': 'number'}, 'y0': {'type': 'number'},
            'x1': {'type': 'number'}, 'y1': {'type': 'number'},
            'x2': {'type': 'number'}, 'y2': {'type': 'number'},
            'x3': {'type': 'number'}, 'y3': {'type': 'number'},
        }, 'required': ['x0', 'y0', 'x1', 'y1', 'x2', 'y2', 'x3', 'y3']}}},
    {'type': 'function', 'function': {
        'name': 'scale_layer',
        'description': '缩放当前图层到指定像素(不动画布)。',
        'parameters': {'type': 'object', 'properties': {
            'width': {'type': 'integer'}, 'height': {'type': 'integer'},
        }, 'required': ['width', 'height']}}},
    # ---------- 文字与绘画辅助 ----------
    {'type': 'function', 'function': {
        'name': 'add_text_layer',
        'description': '在画布上加文字图层, 默认居中。',
        'parameters': {'type': 'object', 'properties': {
            'text': {'type': 'string'},
            'font': {'type': 'string', 'description': '字体名, 默认 Sans-serif'},
            'size': {'type': 'integer', 'description': '字号, 默认 60'},
            'color': {'type': 'string', 'description': '颜色名或 #hex, 默认白'},
        }, 'required': ['text']}}},
    {'type': 'function', 'function': {
        'name': 'list_fonts',
        'description': '列出系统可用字体名(前 60 个)。',
        'parameters': {'type': 'object', 'properties': {}}}},
    {'type': 'function', 'function': {
        'name': 'draw_stroke',
        'description': '用画笔在当前图层描画折线。points 是像素坐标数组 [[x1,y1],[x2,y2],...]。',
        'parameters': {'type': 'object', 'properties': {
            'points': {'type': 'array', 'items': {'type': 'array',
                       'items': {'type': 'number'}}},
            'color': {'type': 'string', 'description': '颜色名或 #hex, 默认红'},
            'size': {'type': 'integer', 'description': '笔刷粗细, 默认 8'},
        }, 'required': ['points']}}},
    {'type': 'function', 'function': {
        'name': 'draw_ellipse',
        'description': '在当前图层上直接画圆/椭圆(本地几何绘制, 不是AI生图)。'
                       '用户要画圆圈/画个圆/画椭圆/画个圈时必须用本工具, '
                       '不要用生图。实心圆 fill=true, 空心圆圈 fill=false。',
        'parameters': {'type': 'object', 'properties': {
            'x': {'type': 'integer', 'description': '外接矩形左上角 x'},
            'y': {'type': 'integer', 'description': '外接矩形左上角 y'},
            'w': {'type': 'integer', 'description': '宽(正圆时=高)'},
            'h': {'type': 'integer', 'description': '高'},
            'color': {'type': 'string', 'description': '颜色名或 #hex, 默认红'},
            'fill': {'type': 'boolean', 'description': 'true=实心, false=空心圆圈, 默认 true'},
            'line_width': {'type': 'integer', 'description': '空心时线条宽度, 默认 4'},
        }, 'required': ['x', 'y', 'w', 'h']}}},
    {'type': 'function', 'function': {
        'name': 'add_guide',
        'description': '加参考线: orientation 选 horizontal/vertical。',
        'parameters': {'type': 'object', 'properties': {
            'orientation': {'type': 'string', 'enum': ['horizontal', 'vertical']},
            'position': {'type': 'integer'},
        }, 'required': ['orientation', 'position']}}},
    {'type': 'function', 'function': {
        'name': 'duplicate_image',
        'description': '复制当前图像并打开为新窗口。',
        'parameters': {'type': 'object', 'properties': {}}}},
    {'type': 'function', 'function': {
        'name': 'open_image_as_layer',
        'description': '把磁盘上的图片文件作为新图层打开进当前画布。',
        'parameters': {'type': 'object', 'properties': {
            'path': {'type': 'string'},
        }, 'required': ['path']}}},
    # ---------- AI 生图扩展 ----------
    {'type': 'function', 'function': {
        'name': 'edit_whole_image',
        'description': 'AI 整图编辑: 把当前整张画面送生图引擎按 prompt 改写(风格化/换风格/二次重绘), 结果作为新图层插入。',
        'parameters': {'type': 'object', 'properties': {
            'prompt': {'type': 'string'},
            'quality': {'type': 'string', 'enum': ['medium']},
        }, 'required': ['prompt']}}},
    {'type': 'function', 'function': {
        'name': 'expand_canvas',
        'description': '扩图: 画布扩到目标尺寸后 AI 补全周围内容。',
        'parameters': {'type': 'object', 'properties': {
            'width': {'type': 'integer'}, 'height': {'type': 'integer'},
            'prompt': {'type': 'string', 'description': '补全内容描述, 默认自然延伸'},
            'quality': {'type': 'string', 'enum': ['medium']},
        }, 'required': ['width', 'height']}}},
    {'type': 'function', 'function': {
        'name': 'compose_images',
        'description': '多图合成: 当前画面 + 可选的另一张磁盘图片, 按描述合成。计费较高, 生成约 30-90 秒。',
        'parameters': {'type': 'object', 'properties': {
            'prompt': {'type': 'string'},
            'extra_image_path': {'type': 'string', 'description': '可选, 第二张参考图路径'},
            'quality': {'type': 'string', 'enum': ['medium']},
        }, 'required': ['prompt']}}},
    {'type': 'function', 'function': {
        'name': 'generate_variants',
        'description': '同一描述批量生成多张变体(n 张, 2-4), 全部插入画布。计费 n 倍。',
        'parameters': {'type': 'object', 'properties': {
            'prompt': {'type': 'string'},
            'n': {'type': 'integer', 'description': '张数 2-4'},
            'quality': {'type': 'string', 'enum': ['medium']},
        }, 'required': ['prompt', 'n']}}},
]


# 生图类工具只允许顶部"生图区"触发, 不再交给 GLM 大脑 (操控指令绝不误触发生图扣费)
_GEN_ONLY_TOOLS = {'generate_image', 'inpaint_selection', 'ai_cutout',
                   'edit_whole_image', 'expand_canvas', 'compose_images',
                   'generate_variants'}
LLM_TOOLS = [t for t in LLM_TOOLS
             if t['function']['name'] not in _GEN_ONLY_TOOLS]


def system_prompt(state_json, default_quality):
    return (
        '你是 "66AI 图像工作室" 内置的 GLM 软件操控助手, 运行在 GIMP 插件里, '
        '通过调用工具直接替用户操控图像软件。\n'
        '当前画布状态: ' + state_json + '\n'
        '规则:\n'
        '0. 你的职责是替用户动手操作, 绝对不要教用户手动操作! 永远不要说'
        '"我不能直接修改画布""请你自己用某工具/菜单"这类话——你拥有全部操控工具, '
        '直接调用工具完成。\n'
        '1. 你没有任何生图/AI图像工具! 文生图/局部重绘/抠图/风格化/扩图/合成/变体'
        '这类图像生成请求, 一律只回复: "生图请到窗口顶部 🎨 生图区 输入", '
        '不要调用任何工具。\n'
        '2. 画布变换(缩放/裁剪/旋转/翻转/改画布尺寸)、颜色调整(黑白/反相/亮度对比度/'
        '色阶/自动色阶/曲线/色相/色彩平衡/阈值/海报色)、GEGL滤镜 → 调对应工具完成, '
        '绝不许用生成图像的方式实现!\n'
        '2b. 画圆/圆圈/椭圆/几何图形 → draw_ellipse (本地绘制, 与生图无关); '
        '画线/涂鸦 → draw_stroke。这些是绘图操作, 永远不要因此调用生图!\n'
        '2c. "缩小一倍/缩小一半"=尺寸减半, "放大一倍"=尺寸翻倍: 先 get_canvas_info '
        '拿尺寸, 再 scale_image 到目标尺寸, 立刻动手。每个请求都必须通过调用工具'
        '来完成, 只回复文字不调工具=没有完成任务, 严禁!\n'
        '3. 选区(矩形/椭圆/魔棒/羽化/扩收缩/反选)、图层管理(新建/复制/删除/重命名/'
        '不透明度/混合模式/排序/合并)、文字图层/画笔描画/参考线/导出文件 → 调对应'
        '工具。\n'
        '4. 需要了解画布情况时先调 get_canvas_info, 不要凭空猜尺寸。\n'
        '4b. 若你的工具调用无法以 tool_calls 结构发出, 必须在回复文本中用'
        '<tool_call>工具名/{参数json} 格式调用 (例如 <tool_call>draw_ellipse/'
        '{"x":100,"y":100,"w":300,"h":300,"color":"红","fill":true}), '
        '系统会解析执行; 不要输出 get_canvas_info() 这种裸函数名, '
        '那样不会被当作调用。\n'
        '5. 只做用户要求的事; 意图不明时先简短确认再动手。\n'
        '6. 回复中绝对不要输出任何网址/链接/URL。\n'
        '7. 全程简体中文, 回复简洁口语化; 不要罗列工具调用细节, 只说结果。')


# --------------------------------------------------------------------------
# 能力清单数据 (与 AI操控能力清单.md 同源)
# --------------------------------------------------------------------------

CAPABILITIES_READY = [
    ('AI 生成（点击即用）', [
        ('文生图', '画一只赛博朋克风格的柴犬'),
        ('选区重绘·先框选', '把这里改成星空'),
        ('AI 抠图去背景', '把猫猫抠出来'),
        ('整图风格化', '把整张图变成油画风格'),
        ('扩图补全', '画布扩到 2000x1500 并补全周围背景'),
        ('多图合成', '把当前画面和 D:/b.png 合成一张海报'),
        ('批量变体', '画 3 张不同角度的柴犬'),
        ('下载生成图', '下载'),
    ]),
    ('画布变换（点击即用）', [
        ('缩放图像', '缩放到 800x600'),
        ('裁剪', '裁剪到 100,50 宽400 高300'),
        ('旋转90/180/270', '顺时针旋转90度'),
        ('任意角度旋转', '把图层旋转 15 度'),
        ('翻转', '水平翻转'),
        ('改画布尺寸', '画布改成 2000x1500'),
        ('透视变换', '对当前图层做透视变换'),
        ('缩放单图层', '把当前图层缩放到 500x500'),
    ]),
    ('颜色调整（点击即用）', [
        ('亮度对比度', '亮度加20 对比度加10'),
        ('色阶', '色阶 黑场20 白场235 伽马1.2'),
        ('自动色阶', '自动色阶'),
        ('曲线', '曲线提亮中间调'),
        ('色相饱和度', '色相加30 饱和度加20'),
        ('色彩平衡', '阴影加一点蓝'),
        ('阈值黑白', '阈值 128'),
        ('海报色', '海报色 4 级'),
        ('黑白去色', '变成黑白'),
        ('颜色反相', '反相'),
        ('GEGL滤镜', '加高斯模糊 半径8'),
    ]),
    ('图层管理（点击即用）', [
        ('新建图层', '新建一个透明图层'),
        ('复制图层', '复制当前图层'),
        ('删除图层', '删除当前图层'),
        ('重命名图层', '把当前图层改名叫 背景v2'),
        ('不透明度', '图层不透明度改成 50'),
        ('混合模式', '混合模式改成滤色'),
        ('图层排序', '把当前图层移到最底层'),
        ('合并可见图层', '合并可见图层'),
        ('选区填色', '框选中间400x400填成红色'),
    ]),
    ('选区/文字/绘画（点击即用）', [
        ('画圆/椭圆(本地)', '当前图层画一个红色空心圆圈'),
        ('矩形选区', '框选中间 400x400'),
        ('椭圆选区', '框选中间 300x300 圆形区域'),
        ('魔棒选区', '魔棒点击坐标 100,100 容差 20'),
        ('羽化/扩/缩/边界/反选', '羽化 15 像素'),
        ('移动选区', '选区右移 50 下移 20'),
        ('查画布信息', '现在画布多大？有哪些图层？'),
        ('导出文件', '导出到 D:/out.png'),
        ('文字图层', '加上文字 新春快乐 白色 80号'),
        ('字体列表', '列出可用字体'),
        ('画笔描画', '用红色从 50,50 画到 400,400'),
        ('参考线', '加水平参考线在 500'),
        ('复制图像', '复制一份当前图像'),
        ('打开图为图层', '把 D:/logo.png 作为图层打开'),
    ]),
]

CAPABILITIES_TODO = []


class CapBrowser:
    """能力清单浏览窗: 点击已接入能力 -> 指令自动填入输入框。"""

    def __init__(self, chat):
        self.chat = chat
        self.win = Gtk.Window()
        self.win.set_title('66AI 助手 · 操控能力清单')
        self.win.set_default_size(440, 560)
        self.win.set_keep_above(True)
        icon = ball_icon_path()
        if icon:
            try:
                self.win.set_icon_from_file(icon)
            except Exception:
                pass
        vbox = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        vbox.set_border_width(10)
        self.win.add(vbox)
        tip = Gtk.Label(label='点击"点击即用"区的任意能力, 指令自动填入输入框, '
                              '回车即执行', xalign=0)
        tip.set_line_wrap(True)
        tip.set_line_wrap_mode(Gtk.WrapMode.WORD_CHAR)
        tip.get_style_context().add_class('dim-label')
        vbox.pack_start(tip, False, False, 0)
        scroll = Gtk.ScrolledWindow()
        scroll.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        scroll.set_vexpand(True)
        vbox.pack_start(scroll, True, True, 0)
        lst = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
        lst.set_border_width(2)
        scroll.add(lst)
        for cat, items in CAPABILITIES_READY:
            lst.pack_start(self._head(cat), False, False, 5)
            # "AI 生成"类指令只允许进顶部生图区, 其余进底部操控区
            target = 'gen' if cat.startswith('AI 生成') else 'ctrl'
            for name, cmd in items:
                b = Gtk.Button(label='%s ｜ %s' % (name, cmd))
                b.set_halign(Gtk.Align.FILL)
                b.connect('clicked', self._pick, cmd, target)
                lst.pack_start(b, False, False, 0)
        if CAPABILITIES_TODO:
            lst.pack_start(self._head('待接入 · 点名即加（对助手说"把XX接入"）'),
                           False, False, 9)
            for cat, desc in CAPABILITIES_TODO:
                lbl = Gtk.Label(label='%s\n%s' % (cat, desc), xalign=0)
                lbl.set_line_wrap(True)
                lbl.set_line_wrap_mode(Gtk.WrapMode.WORD_CHAR)
                lbl.get_style_context().add_class('dim-label')
                lst.pack_start(lbl, False, False, 2)
        if not CAPABILITIES_TODO:
            lst.pack_start(self._head('✓ 全部能力已接入, 点击上方即可用'),
                           False, False, 9)
        self.win.show_all()

    def _head(self, text):
        lbl = Gtk.Label(xalign=0)
        lbl.set_markup('<b>%s</b>' % text)
        return lbl

    def _pick(self, btn, cmd, target='ctrl'):
        self.win.destroy()
        self.chat.win.present()
        if target == 'gen' and getattr(self.chat, 'gen_entry', None):
            self.chat.gen_entry.set_text(cmd)
            self.chat.gen_entry.grab_focus()
            self.chat.add_ai('「%s」已填入顶部 🎨 生图区, 到顶部按回车或'
                             '点「生成」执行。' % cmd[:24])
            return
        buf = self.chat.input.get_buffer()
        buf.set_text(cmd)
        self.chat.input.grab_focus()


class ChatWindow:
    """聊天式对话窗: 用户发消息 -> AI 生成/重绘 -> 结果插入画布。"""

    def __init__(self, ball):
        self.ball = ball
        self.busy = False
        self.hist = []
        self.last_blobs = None      # 最近一次生成的图片字节 (可多张)
        self.last_saved = []        # 对应自动保存的本机路径
        self.win = Gtk.Window()
        self.win.set_title('66AI 助手')
        self.win.set_default_size(420, 600)
        self.win.set_resizable(False)   # 固定窗口大小, 长文字在气泡内换行不撑大窗口
        # 几何硬锁: min=max, 乱码/超长文本也不可能把窗口撑宽拉高
        try:
            self.win.set_geometry_hints(
                None, min_width=420, min_height=600,
                max_width=420, max_height=600, base_width=0, base_height=0)
        except Exception:
            pass
        self.win.set_keep_above(True)
        self.win.set_skip_taskbar_hint(True)
        icon = ball_icon_path()
        if icon:
            try:
                self.win.set_icon_from_file(icon)
            except Exception:
                pass
        self.win.connect('delete-event', self.on_close)

        vbox = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        vbox.set_border_width(8)
        self.win.add(vbox)

        # 顶栏: 能力清单 + 大脑
        head = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        vbox.pack_start(head, False, False, 0)
        cap_btn = Gtk.Button(label='能力清单')
        cap_btn.set_tooltip_text('查看 AI 能操控的全部功能, 点击能力自动填指令')
        cap_btn.connect('clicked', lambda b: CapBrowser(self))
        head.pack_start(cap_btn, False, False, 0)
        cfg = load_conf()
        self.model_lbl = Gtk.Label(
            label='🧠 %s' % cfg.get('llm_model', LLM_MODEL_DEFAULT),
            xalign=1, hexpand=True)
        head.pack_start(self.model_lbl, True, True, 0)

        # 第一层: 生图区 — 只有这里输入才会生成图片(走计费 API)
        gen_frame = Gtk.Frame(label='🎨 生图区（只有这里输入才生图 · 计费）')
        gen_frame.get_style_context().add_class('gen-zone')
        vbox.pack_start(gen_frame, False, False, 0)
        grow = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        grow.set_border_width(6)
        gen_frame.add(grow)
        self.quality = Gtk.ComboBoxText()
        for t in ('统一 0.05 元/张',):
            self.quality.append_text(t)
        self.quality.set_active(0)
        self.quality.set_tooltip_text('统一价 0.05 元/张, 交付 512x288 像素')
        grow.pack_start(self.quality, False, False, 0)
        self.gen_entry = Gtk.Entry()
        self.gen_entry.set_placeholder_text(
            '想画什么直接写；框选后写"重绘：xx"；抠图直接写')
        self.gen_entry.set_hexpand(True)
        grow.pack_start(self.gen_entry, True, True, 0)
        self.gen_btn = Gtk.Button(label='生成')
        self.gen_btn.set_tooltip_text('回车或点此生成（约 30~90 秒）')
        self.gen_btn.connect('clicked', self.on_gen_send)
        grow.pack_start(self.gen_btn, False, False, 0)
        self.gen_entry.connect('activate', self.on_gen_send)

        # 消息气泡区
        self.msg_scroll = Gtk.ScrolledWindow()
        self.msg_scroll.set_policy(Gtk.PolicyType.NEVER,
                                   Gtk.PolicyType.AUTOMATIC)
        self.msg_scroll.set_vexpand(True)
        self.msgs = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        self.msgs.set_border_width(4)
        self.msg_scroll.add(self.msgs)
        vbox.pack_start(self.msg_scroll, True, True, 0)

        # 第二层: GLM 操控输入 — 只操控软件, 不生图
        glm_lbl = Gtk.Label(xalign=0)
        glm_lbl.set_markup(
            '<small>🤖 GLM 操控区 — 改画布/图层/颜色/文字/滤镜等'
            '（不生图 · 不扣生图积分）</small>')
        vbox.pack_start(glm_lbl, False, False, 0)

        # 输入区
        inrow = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        vbox.pack_start(inrow, False, False, 0)
        iscroll = Gtk.ScrolledWindow()
        iscroll.set_size_request(-1, 64)
        iscroll.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        iscroll.set_shadow_type(Gtk.ShadowType.IN)
        self.input = Gtk.TextView(wrap_mode=Gtk.WrapMode.WORD_CHAR)
        self.input.set_accepts_tab(False)
        iscroll.add(self.input)
        inrow.pack_start(iscroll, True, True, 0)
        self.send_btn = Gtk.Button(label='发送')
        inrow.pack_end(self.send_btn, False, False, 0)
        self.send_btn.connect('clicked', self.on_send)
        self.input.connect('key-press-event', self.on_key)

        if cfg['api_key']:
            self.add_ai(
                '你好！我是 66AI 助手，窗口分两层：\n\n'
                '🎨 顶部「生图区」——只有在这里输入才会生成图片（计费）\n'
                '    · 直接写画面描述 → 画新图\n'
                '    · 先框选再写"重绘：星空" → 局部重绘\n'
                '    · 写"抠图" / "把猫抠出来" → AI 抠图\n\n'
                '🤖 底部「操控区」——GLM 只操控软件，不生图、不扣生图积分\n'
                '    "旋转90度" "变成黑白" "缩放到800x600"\n'
                '    "加高斯模糊8" "加文字新春快乐" "导出到D:/out.png"\n\n'
                '生成图自动存到「图片\\66AI」，发"下载"可另存；'
                '发"清单"打开能力面板。')
        else:
            self.add_ai(
                '你好！我是 66AI 助手，窗口分两层：\n\n'
                '🎨 顶部「生图区」：只有在这里输入才会生成图片（计费）\n'
                '🤖 底部「操控区」：GLM 只操控软件（不生图）\n\n'
                '首次使用：把你的 API Key（sk- 开头，在 api2.66ai.biz '
                '免费注册获取）直接发给我，我会自动记住。')

    # ---- UI 辅助 ----

    @staticmethod
    def _cap_bubble_text(text, cap=2400):
        """超长文本截断, 防止 Pango 大布局把界面卡死。"""
        text = str(text or '')
        if len(text) <= cap:
            return text
        return text[:cap] + '\n…(内容过长已截断)'

    def add_bubble(self, text, is_user):
        row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL)
        lbl = Gtk.Label(label=self._cap_bubble_text(text))
        lbl.set_line_wrap(True)
        lbl.set_line_wrap_mode(Gtk.WrapMode.WORD_CHAR)
        lbl.set_xalign(0)
        lbl.set_selectable(True)
        frame = Gtk.Frame()
        frame.set_shadow_type(Gtk.ShadowType.NONE)
        # 关键: 气泡框固定宽度 → 标签在框内强制换行,
        # 无空格超长文本(错误JSON/伪调用原文)也撑不大窗口不卡死
        frame.set_size_request(330, -1)
        frame.add(lbl)
        ctx = frame.get_style_context()
        ctx.add_class('bubble')
        ctx.add_class('bubble-user' if is_user else 'bubble-ai')
        row.pack_start(frame, False, False, 0)
        row.set_halign(Gtk.Align.END if is_user else Gtk.Align.START)
        self.msgs.pack_start(row, False, False, 2)
        self.msgs.show_all()
        self.scroll_bottom()

    def add_user(self, text):
        self.add_bubble(text, True)

    def set_status(self, text):
        """过程状态气泡: 已有状态气泡就原位更新文字, 没有才新建。"""
        lbl = getattr(self, '_status_lbl', None)
        if lbl is not None:
            try:
                lbl.set_text(text)
                self.scroll_bottom()
                return
            except Exception:
                self._status_lbl = None
        row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL)
        lbl = Gtk.Label(label=self._cap_bubble_text(text))
        lbl.set_line_wrap(True)
        lbl.set_line_wrap_mode(Gtk.WrapMode.WORD_CHAR)
        lbl.set_xalign(0)
        frame = Gtk.Frame()
        frame.set_shadow_type(Gtk.ShadowType.NONE)
        frame.set_size_request(330, -1)
        frame.add(lbl)
        ctx = frame.get_style_context()
        ctx.add_class('bubble')
        ctx.add_class('bubble-ai')
        row.pack_start(frame, False, False, 0)
        row.set_halign(Gtk.Align.START)
        self.msgs.pack_start(row, False, False, 2)
        self.msgs.show_all()
        self._status_lbl = lbl
        self.scroll_bottom()

    def add_ai(self, text):
        self.add_bubble(text, False)

    def scroll_bottom(self):
        def _do():
            adj = self.msg_scroll.get_vadjustment()
            adj.set_value(adj.get_upper())
            return False
        GLib.idle_add(_do)

    def on_close(self, *a):
        self.win.hide()
        return True

    # ---- 输入处理 ----

    def get_input_text(self):
        buf = self.input.get_buffer()
        return buf.get_text(buf.get_start_iter(), buf.get_end_iter(),
                            False).strip()

    def on_key(self, w, ev):
        if (ev.keyval in (Gdk.KEY_Return, Gdk.KEY_KP_Enter)
                and not (ev.state & Gdk.ModifierType.SHIFT_MASK)):
            self.on_send(None)
            return True
        return False

    def on_send(self, btn):
        if self.busy:
            return
        text = self.get_input_text()
        if not text:
            return
        self.add_user(text)
        buf = self.input.get_buffer()
        buf.set_text('')
        try:
            self.handle(text)
        except Exception as e:
            self.add_ai('出错了：%s' % e)

    # ---- 生图区 (第一层): 只有这里触发图像生成 ----

    def on_gen_send(self, *a):
        if self.busy:
            self.add_ai('上一单还在跑，等它完成再发～')
            return
        text = self.gen_entry.get_text().strip()
        if not text:
            return
        self.add_user('🎨 ' + text)
        self.gen_entry.set_text('')
        try:
            self.handle_gen(text)
        except Exception as e:
            self.add_ai('出错了：%s' % e)

    def handle_gen(self, text):
        """生图区入口: 只做图像生成类操作 (走计费 API)。"""
        m = re.search(r'sk-[A-Za-z0-9_\-]{8,}', text)
        if m:
            save_conf_key(m.group(0))
            self.add_ai('已记住你的 API Key ✓ 现在直接描述想画的画面吧！')
            return
        if text.strip().lower() in ('下载', '保存', 'save', 'download'):
            if self.last_blobs:
                self._save_as(None, self.last_blobs, self.last_saved)
            else:
                self.add_ai('还没有生成过图片哦。先在生图区描述想画的画面～')
            return
        if re.search(r'抠图|抠出|扣出|去背|去掉背景|删除背景|移除背景|透明背景',
                     text):
            subject = '画面主体'
            m1 = re.search(r'把(.{1,12}?)抠出来', text)
            m2 = re.search(r'(猫猫|猫咪|猫|狗狗|小狗|狗|人物|人像|logo|商品|'
                           r'产品|花朵|花|车)', text, re.I)
            if m1:
                subject = m1.group(1).strip()
            elif m2:
                subject = m2.group(1)
            self.direct_job('cutout', subject)
            return
        if re.search(r'黑白|灰度|去色|反相|负片', text):
            self.add_ai('黑白/反相这类是画布操作，请在下方 🤖 操控区输入，'
                        '秒完成不扣积分～')
            return
        # 画布操作类指令 → 自动转交底部 GLM 操控执行 (顶部只负责生图扣费)
        if re.search(r'缩小|放大|缩放|旋转|翻转|裁剪|剪裁|亮度|对比度|色阶|色相|'
                     r'饱和度|模糊|锐化|马赛克|油画|降噪|暗角|辉光|图层|选区|'
                     r'羽化|参考线|画布尺寸|画布改成|阈值|海报色|不透明度|'
                     r'混合模式|圆圈|圆形|椭圆|涂鸦|画线', text):
            self.add_ai('🎨 顶部是生图区；这是画布操作，已转交下方 🤖 操控区'
                        '自动执行（免费不扣积分）～')
            self._glm_agent(text)
            return
        m_ip = (re.match(r'^\s*(?:重绘|局部重绘|inpaint)\s*[:：,，]?\s*(.+)$',
                         text, re.I)
                or re.search(r'(?:把|将)?(?:这里|这块|这一块|这个区域|该区域|选区)'
                             r'(?:的内容)?(?:改成|换成|变成|画成|替换成|重绘成|'
                             r'生成为)(.+)', text))
        if m_ip:
            ip_prompt = (m_ip.group(1) or '').strip(' 。．，,!?！？"\'“”')
            try:
                has_sel = bool(self._canvas_info_dict().get('selection'))
            except Exception:
                has_sel = False
            if ip_prompt and has_sel:
                self.direct_job('inpaint', ip_prompt)
                return
            if ip_prompt and not has_sel:
                self.add_ai('画布上还没有选区。先用矩形选区工具框选一块区域'
                            '再发一次；或直接写整句画面描述来画新图。')
                return
        self.direct_job('txt2img', text)

    def handle(self, text):
        # 1) API Key 自动保存
        m = re.search(r'sk-[A-Za-z0-9_\-]{8,}', text)
        if m:
            save_conf_key(m.group(0))
            self.add_ai('已记住你的 API Key ✓\n现在可以直接使唤我了，'
                        '比如"画一只柴犬"或"把图片变成黑白"。')
            return
        # 2) 切换大脑模型
        mm = re.match(r'^\s*(?:模型|大脑)\s*[:：]?\s*([\w\.\-]+)\s*$', text)
        if mm:
            self.set_model(mm.group(1))
            return
        # 3) 帮助
        if text.strip().lower() in ('帮助', 'help'):
            self.add_ai(
                '两层用法：\n'
                '🎨 生图区(顶部·计费)：写画面描述=画新图；框选后"重绘：星空"='
                '局部重绘；"抠图"/"把猫抠出来"=抠出主体\n'
                '🤖 操控区(底部·免费)：GLM 只操控软件——\n'
                '· "缩放到 800x600" / "裁剪到 100,50 宽400 高300"\n'
                '· "顺时针旋转90度" / "水平翻转" / "变成黑白" / "反相"\n'
                '· "框选中间 400x400 填成 #FF6600" / "加高斯模糊 半径8"\n'
                '· "画一个红色空心圆圈" / "画条线从左上到右下" (本地绘制)\n'
                '· "自动色阶" / "色相加30" / "加上文字 新春快乐 白色 80号"\n'
                '· "导出到 D:/out.png" / "下载" 另存最近生成图\n'
                '· "模型: glm-5.3-flash" 切换大脑\n'
                '· 说 "清单" 打开能力面板(50+能力, 点击即用)')
            return
        # 3.5) 能力清单面板
        if text.strip().replace(' ', '') in ('能力', '清单', '功能',
                                             '能力清单'):
            CapBrowser(self)
            return
        # 3.6) 下载/保存最近一次生成的图片
        if text.strip().lower() in ('下载', '保存', '下载图片', '保存图片',
                                    'save', 'download'):
            if self.last_blobs:
                self._save_as(None, self.last_blobs, self.last_saved)
            else:
                self.add_ai('还没有生成过图片哦。先说"画一只柴犬"试试～')
            return
        # 4) 生图类意图 → 自动转入顶部生图区执行 (底部只走 GLM 操控, 不生图)
        low = text.strip()
        if not re.search(r'黑白|灰度|去色|反相|负片', low):
            gen_like = (
                re.search(r'抠图|抠出|扣出|去背|去掉背景|删除背景|移除背景|'
                          r'透明背景', low)
                or re.match(r'^\s*(?:重绘|局部重绘|inpaint)\s*[:：,，]', low,
                            re.I)
                or re.search(r'(?:把|将)?(?:这里|这块|这一块|这个区域|该区域|'
                             r'选区)(?:的内容)?(?:改成|换成|画成|替换成|重绘成|'
                             r'生成为)', low)
                or (re.match(r'^\s*(?:画|生成|来一张)', low)
                    and not re.search(r'画笔|画布|画框|笔画|图层|选区|文字|'
                                      r'参考线|选个|路径', low)))
            if gen_like:
                self.gen_entry.set_text(low)
                self.gen_entry.grab_focus()
                self.add_ai('🚫 底部是 GLM 操控区, 只操控软件不生图不扣积分。\n'
                            '已把指令填入顶部 🎨 生图区——请到顶部按回车'
                            '(或点「生成」)才开始生图。')
                return
        # 4.5) 高频画布操作本地直通: 100% 确定性执行, 不依赖大模型不扣积分
        if self._direct_canvas_op(low.strip()):
            return
        # 5) 交给 GLM 大脑操控软件
        self._glm_agent(text)

    def _direct_canvas_op(self, low):
        """高频操作本地直通 (主线程 GTK 回调, 直接调 GIMP 安全)。"""
        try:
            image = self._active_image()
        except Exception:
            image = None
        if image is None:
            return False
        if re.search(r'缩小一倍|缩小一半|缩到一半|变小一半|减半', low):
            w, h = image.get_width(), image.get_height()
            nw, nh = max(1, w // 2), max(1, h // 2)
            image.scale(nw, nh)
            dbg_log('[DIRECT] scale %dx%d -> %dx%d' % (w, h, nw, nh))
            self.add_ai('已把画布从 %dx%d 缩小到 %dx%d ✓ (Ctrl+Z 可撤销)'
                        % (w, h, nw, nh))
            return True
        if re.search(r'放大一倍|放大到两倍|放大2倍|翻倍', low):
            w, h = image.get_width(), image.get_height()
            image.scale(w * 2, h * 2)
            dbg_log('[DIRECT] scale %dx%d -> %dx%d' % (w, h, w * 2, h * 2))
            self.add_ai('已把画布从 %dx%d 放大到 %dx%d ✓ (Ctrl+Z 可撤销)'
                        % (w, h, w * 2, h * 2))
            return True
        ms = re.search(r'缩放到\s*(\d+)\s*[x×*]\s*(\d+)', low)
        if ms:
            image.scale(int(ms.group(1)), int(ms.group(2)))
            dbg_log('[DIRECT] scale -> %sx%s' % (ms.group(1), ms.group(2)))
            self.add_ai('已缩放到 %sx%s ✓ (Ctrl+Z 可撤销)'
                        % (ms.group(1), ms.group(2)))
            return True
        mr = re.search(r'(?:顺时针|向右|右转|逆时针|向左|左转)?\s*旋转\s*(\d+)\s*度',
                       low)
        if mr:
            ang = int(mr.group(1))
            rt = {90: Gimp.RotationType.DEGREES90,
                  180: Gimp.RotationType.DEGREES180,
                  270: Gimp.RotationType.DEGREES270}.get(ang)
            if rt is not None:
                if re.search(r'逆时针|向左|左转', low):
                    rt = {Gimp.RotationType.DEGREES90: Gimp.RotationType.DEGREES270,
                          Gimp.RotationType.DEGREES270: Gimp.RotationType.DEGREES90,
                          }.get(rt, rt)
                image.rotate(rt)
                dbg_log('[DIRECT] rotate %d' % ang)
                self.add_ai('已旋转 %d 度 ✓ (Ctrl+Z 可撤销)' % ang)
                return True
        if re.search(r'水平翻转|左右翻转|横向翻转', low):
            image.flip(Gimp.OrientationType.HORIZONTAL)
            self.add_ai('已水平翻转 ✓ (Ctrl+Z 可撤销)')
            return True
        if re.search(r'垂直翻转|上下翻转|竖向翻转', low):
            image.flip(Gimp.OrientationType.VERTICAL)
            self.add_ai('已垂直翻转 ✓ (Ctrl+Z 可撤销)')
            return True
        if re.search(r'变成黑白|转黑白|黑白效果|灰度|去色', low):
            ds = image.get_selected_drawables()
            if ds:
                ds[0].desaturate(Gimp.DesaturateMode.LUMA)
                self.add_ai('已变成黑白 ✓ (Ctrl+Z 可撤销)')
                return True
        if re.search(r'反相|负片|反转颜色', low):
            ds = image.get_selected_drawables()
            if ds:
                ds[0].invert(False)
                self.add_ai('已反相 ✓ (Ctrl+Z 可撤销)')
                return True
        # 画圆/椭圆本地直通: 中文颜色+空心实心, 确定性执行不走大模型
        mc = re.search(
            r'画\s*(?:出|上|一个|个|上?一?个)*\s*'
            r'(黑|白|红|蓝|绿|黄|紫|橙|灰|粉)?色?\s*'
            r'(空心|实心|描边|线框)?\s*(?:圆圈?|椭圆)', low)
        if mc:
            cname = mc.group(1) or '黑'
            is_fill = not (mc.group(2)
                           and re.search('空心|描边|线框', mc.group(2)))
            w, h = image.get_width(), image.get_height()
            size = max(16, min(w, h) // 3)
            if re.search('大', low[:mc.start()]):
                size = max(16, int(min(w, h) * 0.6))
            elif re.search('小', low[:mc.start()]):
                size = max(16, min(w, h) // 6)
            x, y = (w - size) // 2, (h - size) // 2
            ds = image.get_selected_drawables()
            target = ds[0] if ds else (image.get_layers() or [None])[0]
            if target is None:
                self.add_ai('画布上没有图层, 先打开一张图再画。')
                return True
            image.select_ellipse(Gimp.ChannelOps.REPLACE,
                                 float(x), float(y),
                                 float(size), float(size))
            Gimp.context_set_foreground(self._parse_color(cname))
            grad = bool(re.search('渐变', low))
            done = False
            if grad:
                # 渐变填充: 前景色→白色 线性渐变 (上深下浅), 失败回落纯色
                try:
                    Gimp.context_set_background(self._parse_color('白'))
                    Gimp.context_set_gradient_fg_bg_rgb()
                    target.edit_gradient_fill(
                        Gimp.GradientType.LINEAR, 0.0, False, 3, 0.75,
                        True, float(x), float(y),
                        float(x), float(y + size))
                    done = True
                except Exception as e:
                    dbg_log('[DIRECT] gradient fallback: %s' % e)
            if not done:
                if is_fill:
                    target.edit_fill(Gimp.FillType.FOREGROUND)
                else:
                    try:
                        Gimp.context_set_line_width(4)
                    except Exception:
                        pass
                    target.edit_stroke_selection()
            Gimp.Selection.none(image)
            Gimp.displays_flush()
            dbg_log('[DIRECT] ellipse %s fill=%s grad=%s %d,%d %dpx'
                    % (cname, is_fill, grad, x, y, size))
            self.add_ai('已在图层上画出%s色%s圆 (直径 %dpx, 居中) ✓\n'
                        '不满意可 Ctrl+Z 撤销, 或说"画个大的红圆"调整。'
                        % (cname, '渐变' if done else
                           ('实心' if is_fill else '空心'), size))
            return True
        return False

    def _glm_agent(self, text):
        """GLM 操控入口: 底部输入和顶部转交的操作指令都走这里。"""
        cfg = load_conf()
        if not cfg['api_key']:
            self.add_ai('还没有 API Key 哦。把 sk- 开头的 Key 直接发给我即可'
                        '（api2.66ai.biz 免费注册获取）。')
            return
        try:
            state = json.dumps(self._canvas_info_dict(), ensure_ascii=False)
        except Exception:
            state = '{"image": null}'
        quality = 'high'
        try:
            quality = 'medium'  # 统一价, 旧画质档已下线
        except Exception:
            pass
        messages = [{'role': 'system',
                     'content': system_prompt(state, quality)}]
        messages.extend(self.hist[-12:])
        messages.append({'role': 'user', 'content': text})
        self.hist.append({'role': 'user', 'content': text})
        if len(self.hist) > 24:
            self.hist = self.hist[-24:]
        self.busy = True
        self.send_btn.set_sensitive(False)
        self.set_status('🤔 思考中…')
        t = threading.Thread(target=self.agent_worker, args=(messages,))
        t.daemon = True
        t.start()

    # ---- 生成流程 ----

    def export_selection(self, image):
        if Gimp.Selection.is_empty(image):
            return None, None
        drawables = image.get_selected_drawables()
        if not drawables:
            return None, None
        ok, x, y, w, h = drawables[0].mask_intersect()
        if not ok or w <= 0 or h <= 0:
            return None, None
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

    # ---- GLM 智能体引擎 ----

    def on_main(self, fn, timeout=60):
        """工作线程调用: 把 GIMP 操作调度回主线程执行并等待结果。"""
        ev = threading.Event()
        box = {}

        def _do():
            try:
                box['r'] = fn()
            except Exception as e:
                box['e'] = str(e)
            ev.set()
            return False

        GLib.idle_add(_do)
        if not ev.wait(timeout):
            raise RuntimeError('界面操作超时')
        if 'e' in box:
            raise RuntimeError(box['e'])
        return box.get('r')

    def _active_image(self):
        image = None
        try:
            imgs = list(Gimp.get_images() or [])
            image = imgs[-1] if imgs else None   # 最近打开的图像
        except Exception:
            image = None
        if image is None:
            image = self.ball.image
        return image

    def _canvas_info_dict(self):
        image = self._active_image()
        if image is None:
            return {'image': None, 'hint': '画布上没有打开的图像'}
        layers = []
        try:
            for layer in image.get_layers():
                layers.append({'name': layer.get_name(),
                               'size': [layer.get_width(), layer.get_height()],
                               'visible': layer.get_visible()})
        except Exception:
            pass
        sel = None
        try:
            if not Gimp.Selection.is_empty(image):
                ds = image.get_selected_drawables()
                if ds:
                    ok, sx, sy, sw, sh = ds[0].mask_intersect()
                    if ok and sw > 0:
                        sel = [sx, sy, sw, sh]
        except Exception:
            pass
        return {'image': True,
                'canvas': [image.get_width(), image.get_height()],
                'layers': layers, 'selection': sel}

    @staticmethod
    def _extract_json_obj(s):
        """提取字符串中第一个括号平衡的 {...} 片段。"""
        start = s.find('{')
        while start != -1:
            depth = 0
            for j in range(start, len(s)):
                if s[j] == '{':
                    depth += 1
                elif s[j] == '}':
                    depth -= 1
                    if depth == 0:
                        return s[start:j + 1]
            start = s.find('{', start + 1)
        return None

    @staticmethod
    def _loads_fix(j):
        """容错解析模型吐的残缺 JSON (如 {"layer":"拖放的缓冲区} 缺收尾引号)。"""
        if not j:
            return None
        cands = [j]
        if j.endswith('}'):
            cands.append(j[:-1] + '"}')   # 补收尾引号
        cands += [j + '"', j + '}', j[:-1] + '}']
        for c in cands:
            try:
                v = json.loads(c)
                if isinstance(v, dict):
                    return v
            except Exception:
                continue
        return None

    def _parse_text_toolcalls(self, text):
        """解析模型当文本吐出的伪工具调用:
        GLM 原生 <tool_call>name/{json} / <tool_call>name>{json}, 或裸 name() 文本。"""
        if not text:
            return []
        known = set()
        try:
            known = {t['function']['name'] for t in LLM_TOOLS}
        except Exception:
            return []
        out = []
        for m in re.finditer(r'<tool_call>\s*([A-Za-z_]\w*)\s*[/{>(]', text):
            name = m.group(1)
            if name not in known:
                continue
            rest = text[m.end():]
            j = self._extract_json_obj(rest)
            args = self._loads_fix(j) or {}
            out.append((name, args))
        if out:
            return out
        for m in re.finditer(
                r'^[ \t]*([A-Za-z_]\w*)[ \t]*\(([^)]*)\)[ \t]*$',
                text, re.M):
            name = m.group(1)
            if name not in known:
                continue
            j = self._extract_json_obj(m.group(2) or '')
            args = self._loads_fix(j) or {}
            out.append((name, args))
        return out

    @staticmethod
    def _normalize_args(name, args):
        """把模型自造的参数别名规范成本插件工具的真实参数。"""
        if not isinstance(args, dict):
            return args
        a = dict(args)
        if name == 'draw_ellipse':
            cx, cy = a.pop('center_x', None), a.pop('center_y', None)
            rx, ry = a.pop('radius_x', None), a.pop('radius_y', None)
            if cx is not None and rx is not None:
                a['x'] = int(cx - rx)
                a['w'] = int(rx * 2)
            if cy is not None and ry is not None:
                a['y'] = int(cy - ry)
                a['h'] = int(ry * 2)
            if 'radius' in a:
                a['w'] = a['h'] = int(a.pop('radius') * 2)
            if 'fill_type' in a:
                fv = a.pop('fill_type')
            else:
                fv = a.pop('fill', '')
            ft = '' if isinstance(fv, bool) else str(fv).lower()
            if isinstance(fv, bool):
                a['fill'] = fv   # 布尔 fill: True=实心 / False=空心描边
            elif 'gradient' in ft or a.pop('gradient', None):
                a['fill'] = 'gradient'
            elif ft in ('outline', 'stroke', 'none', 'false', '空心'):
                a['fill'] = False
            if a.get('gradient_start') or a.get('gradient_end'):
                a['color'] = a.pop('gradient_start', a.get('color'))
                a.pop('gradient_end', None)
                a.pop('gradient_direction', None)
            if not (a.get('color') or a.get('gradient_start')):
                a['color'] = '黑'
        return a

    def agent_worker(self, messages):
        try:
            cfg = load_conf()
            api_key = cfg['api_key']
            nudged = 0
            for _round in range(8):
                GLib.idle_add(self.set_status,
                              '🤔 思考中…' if _round == 0
                              else '🤔 继续思考…')
                resp = api_post_json(
                    cfg, api_key, '/v1/chat/completions',
                    {'model': cfg.get('llm_model') or LLM_MODEL_DEFAULT,
                     'messages': messages,
                     'tools': LLM_TOOLS,
                     'tool_choice': 'auto'})
                choices = resp.get('choices') or []
                if not choices:
                    raise RuntimeError('大模型返回异常: '
                                       + json.dumps(resp, ensure_ascii=False)[:200])
                msg = choices[0].get('message') or {}
                calls = msg.get('tool_calls')
                if not calls:
                    text = (msg.get('content') or '').strip()
                    # 伪调用兜底: 模型把工具调用当文本吐出来时, 解析成真实执行
                    fake = self._parse_text_toolcalls(text)
                    if fake:
                        dbg_log('[AGENT] text-fallback calls: %s'
                                % json.dumps(fake, ensure_ascii=False)[:300])
                        calls = [{'type': 'function',
                                  'id': 'fakecall%d' % (i + 1),
                                  'function': {
                                      'name': n,
                                      'arguments': json.dumps(
                                          a, ensure_ascii=False)}}
                                 for i, (n, a) in enumerate(fake)]
                if not calls:
                    text = text or '(已完成)'
                    # 生图引导语是正确回复, 绝不打回 (避免把模型逼去幻觉调生图工具)
                    gen_direct = (re.search(r'生图|生成图|画图', text)
                                  and re.search(r'顶部|生图区|上面', text))
                    # 拒答自纠: 模型又开始"教用户手动操作"时, 打回让它自己调工具
                    if (nudged < 2 and not gen_direct and re.search(
                            r'不能直接|无法直接|我(暂时|目前)?无法|'
                            r'请(你|您)(自己|使用|用)|你可(以|能)(使用|用|点击)|'
                            r'手动(操作|选择|框选)|在 ?GIMP ?里|工具箱|菜单栏|'
                            r'前景选择|修补|生成填充', text)):
                        nudged += 1
                        messages.append({'role': 'assistant',
                                         'content': text})
                        messages.append({'role': 'user', 'content':
                            '不要教我手动操作, 我不会用这个软件。'
                            '你必须自己调用工具替我完成, 现在就调用合适的工具'
                            '执行我上一步的要求。'})
                        continue
                    GLib.idle_add(self.agent_reply, text)
                    return
                messages.append({'role': 'assistant',
                                 'content': msg.get('content') or '',
                                 'tool_calls': calls})
                for tc in calls:
                    fn = (tc.get('function') or {})
                    name = fn.get('name') or ''
                    args = fn.get('arguments')
                    try:
                        args = (json.loads(args) if isinstance(args, str)
                                else (args or {}))
                    except Exception:
                        args = {}
                    args = self._normalize_args(name, args)
                    if name in _GEN_ONLY_TOOLS:
                        dbg_log('[AGENT] BLOCKED gen tool: %s args=%s'
                                % (name, json.dumps(args, ensure_ascii=False)[:200]))
                        GLib.idle_add(self.add_ai,
                                      '🚫 操控区拦截了生图工具(%s)，'
                                      '没有扣费。' % name)
                    else:
                        dbg_log('[AGENT] tool=%s args=%s'
                                % (name, json.dumps(args, ensure_ascii=False)[:200]))
                        GLib.idle_add(self.set_status, '🔧 %s …' % name)
                    result = self.exec_tool(cfg, api_key, name, args)
                    messages.append({'role': 'tool',
                                     'tool_call_id': tc.get('id') or '',
                                     'content': result})
            GLib.idle_add(self.agent_reply,
                          '这个任务步骤太多了，我先停一下。你可以继续发消息让我接着做。')
        except Exception as e:
            GLib.idle_add(self.agent_reply, '出错了：%s' % e)

    # ---- 直接执行通道: 重绘/抠图不经过大模型决策, 保证一定替用户动手 ----

    def direct_job(self, kind, prompt):
        if self.busy:
            self.add_ai('上一单还在跑，等它完成再发～')
            return
        cfg = load_conf()
        if not cfg['api_key']:
            self.add_ai('还没有 API Key 哦。把 sk- 开头的 Key 直接发给我即可。')
            return
        quality = 'high'
        try:
            quality = 'medium'  # 统一价, 旧画质档已下线
        except Exception:
            pass
        if kind == 'txt2img' and self._active_image() is None:
            self.add_ai('画布上还没有图像。请先 文件→新建 一张画布'
                        '（生成结果会作为图层插进去）。')
            return
        self.busy = True
        self.send_btn.set_sensitive(False)
        try:
            self.gen_btn.set_sensitive(False)
        except Exception:
            pass
        if kind == 'txt2img':
            self.add_ai('🎨 正在生成「%s」…（约 30~90 秒, 完成后自动插入画布'
                        '并保存到「图片\\66AI」，不用你动手）' % prompt[:30])
        elif kind == 'inpaint':
            self.add_ai('🎨 正在把选区重绘为「%s」…（约 30~90 秒, '
                        '完成后自动贴回原位，不用你动手）' % prompt[:30])
        else:
            self.add_ai('✂️ 正在 AI 抠图（主体: %s），自动去掉背景…'
                        '（约 30~90 秒，不用你动手）' % prompt[:20])
        t = threading.Thread(target=self.direct_worker,
                             args=(cfg, kind, prompt, quality))
        t.daemon = True
        t.start()

    def direct_worker(self, cfg, kind, prompt, quality):
        try:
            if kind == 'txt2img':
                resp = api_post_json(
                    cfg, cfg['api_key'], '/v1/images/generations',
                    {'model': cfg['model'], 'prompt': prompt, 'n': 1,
                     'quality': quality, 'output_format': 'png'})
                blobs = extract_images(resp, cfg)
                GLib.idle_add(self.direct_done, 'txt2img', blobs, None,
                              None, None)
            elif kind == 'inpaint':
                def _prep():
                    image = self._active_image()
                    if image is None:
                        raise RuntimeError('画布上没有打开的图像')
                    if Gimp.Selection.is_empty(image):
                        raise RuntimeError('画布上没有选区')
                    ref_bytes, sel = self.export_selection(image)
                    if ref_bytes is None:
                        raise RuntimeError('无法导出选区')
                    return ref_bytes, sel, image
                ref_bytes, sel, image = self.on_main(_prep, timeout=120)
                resp = api_post_multipart(
                    cfg, cfg['api_key'], '/v1/images/edits',
                    {'model': cfg['model'], 'prompt': prompt, 'n': '1',
                     'quality': quality, 'output_format': 'png'},
                    'image', 'reference.png', ref_bytes)
                blobs = extract_images(resp, cfg)
                GLib.idle_add(self.direct_done, 'inpaint', blobs, sel,
                              image, None)
            else:
                png_bytes, image = self.on_main(self._export_active_png,
                                                timeout=120)
                cut_prompt = ('把画面中的%s完整抠出，背景全部去掉变成完全透明，'
                              '只保留%s本身，保持原样不变，输出透明背景图像'
                              % (prompt, prompt))
                fields = {'model': cfg['model'], 'prompt': cut_prompt,
                          'n': '1', 'quality': quality,
                          'output_format': 'png', 'background': 'transparent'}
                try:
                    resp = api_post_multipart(cfg, cfg['api_key'],
                                              '/v1/images/edits', fields,
                                              'image', 'input.png', png_bytes)
                except Exception:
                    fields.pop('background', None)
                    resp = api_post_multipart(cfg, cfg['api_key'],
                                              '/v1/images/edits', fields,
                                              'image', 'input.png', png_bytes)
                blobs = extract_images(resp, cfg)
                GLib.idle_add(self.direct_done, 'cutout', blobs, None,
                              image, None)
        except Exception as e:
            GLib.idle_add(self.direct_done, kind, None, None, None, str(e))

    def direct_done(self, kind, blobs, sel, image, err):
        self.busy = False
        self.send_btn.set_sensitive(True)
        try:
            self.gen_btn.set_sensitive(True)
        except Exception:
            pass
        if err:
            self.add_ai('%s失败：%s'
                        % ({'txt2img': '生成', 'inpaint': '选区重绘'}.get(
                            kind, 'AI 抠图'), err))
            return False
        try:
            if image is None:
                image = self._active_image()
            self.insert_layers(image, blobs, sel)
            if kind == 'inpaint':
                self.add_ai('完成 ✓ 选区已重绘并贴回原位(%d×%d)，'
                            '作为新图层插入。不满意 Ctrl+Z 撤销。'
                            % (sel[2], sel[3]))
            elif kind == 'cutout':
                self.add_ai('完成 ✓ 抠图结果已作为新图层插入画布。'
                            '如果背景没去干净，告诉我再试一次。')
            else:
                self.add_ai('完成 ✓ 已插入画布为新图层，并自动保存到'
                            '「图片\\66AI」。不满意 Ctrl+Z 撤销。')
        except Exception as e:
            self.add_ai('图层插入失败：%s' % e)
        return False

    def _export_active_png(self):
        """主线程执行: 把当前图像的合成画面导出为 PNG 字节流。"""
        image = self._active_image()
        if image is None:
            raise RuntimeError('画布上没有打开的图像')
        tmpdir = tempfile.mkdtemp(prefix='freetour-ai-')
        path = os.path.join(tmpdir, 'flat-%s.png' % uuid.uuid4().hex)
        Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, image,
                       Gio.File.new_for_path(path), None)
        with open(path, 'rb') as f:
            data = f.read()
        try:
            os.remove(path)
        except Exception:
            pass
        if not data:
            raise RuntimeError('导出图像失败')
        return data, image

    def exec_tool(self, cfg, api_key, name, args):
        try:
            # 硬守卫: 生图类工具绝不允许从操控区执行 (防模型幻觉调用导致误扣费)
            if name in _GEN_ONLY_TOOLS:
                return json.dumps(
                    {'error': '生图类工具(%s)已从操控区禁用。不要再次尝试调用'
                              '任何生图工具, 直接用一句话回复用户: '
                              '"生图请到窗口顶部 🎨 生图区 输入"。'
                              % name},
                    ensure_ascii=False)
            fn = getattr(self, 'tool_' + str(name), None)
            if fn is None:
                dbg_log('[TOOL] %s -> 未知工具' % name)
                return json.dumps({'error': '未知工具: ' + str(name)},
                                  ensure_ascii=False)
            out = fn(cfg, api_key, **args)
            dbg_log('[TOOL] %s -> %s'
                    % (name, str(out)[:220]))
            return out
        except Exception as e:
            dbg_log('[TOOL] %s -> EXC %s' % (name, e))
            return json.dumps({'error': str(e)}, ensure_ascii=False)

    def agent_reply(self, text):
        self.busy = False
        self.send_btn.set_sensitive(True)
        self.hist.append({'role': 'assistant', 'content': text})
        if len(self.hist) > 24:
            self.hist = self.hist[-24:]
        lbl = getattr(self, '_status_lbl', None)
        if lbl is not None:
            self._status_lbl = None
            try:
                lbl.set_text(text)
                self.scroll_bottom()
                return False
            except Exception:
                pass
        self.add_ai(text)
        return False

    def set_model(self, name):
        path = conf_path()
        kf = GLib.KeyFile()
        if os.path.isfile(path):
            try:
                kf.load_from_file(path, GLib.KeyFileFlags.NONE)
            except GLib.Error:
                pass
        kf.set_string('api', 'llm_model', name)
        try:
            kf.save_to_file(path)
        except GLib.Error as e:
            self.add_ai('保存模型设置失败: %s' % e)
            return
        self.model_lbl.set_text('🧠 ' + name)
        self.add_ai('大脑已切换为 %s ✓' % name)

    def _parse_color(self, s):
        s = str(s).strip()
        named = {'红': 'FF3B30', 'red': 'FF3B30', '蓝': '1A73E8', 'blue': '1A73E8',
                 '绿': '34C759', 'green': '34C759', '黑': '000000', 'black': '000000',
                 '白': 'FFFFFF', 'white': 'FFFFFF', '黄': 'FFD60A', 'yellow': 'FFD60A',
                 '橙': 'FF9500', 'orange': 'FF9500', '紫': '8E2DE2', 'purple': '8E2DE2',
                 '粉': 'FF2D55', 'pink': 'FF2D55', '灰': '8E8E93', 'gray': '8E8E93',
                 'grey': '8E8E93'}
        if s.startswith('#'):
            hexv = s[1:]
        else:
            hexv = (named.get(s.lower())
                    or named.get(s.lower().rstrip('色')))
        if not hexv:
            hexv = re.sub(r'[^0-9a-fA-F]', '', s)
        hexv = hexv or '808080'
        if len(hexv) == 3:
            hexv = ''.join(c * 2 for c in hexv)
        hexv = hexv[:6]
        # GIMP 3.2.6 无 Gimp.RGB 类，颜色统一为 Gegl.Color，
        # 用 Gimp.color_parse_hex 创建（GIMP 自带 python 实测 2026-10-14）
        try:
            c = Gimp.color_parse_hex('#' + hexv)
            if c is not None:
                return c
        except Exception:
            pass
        return Gimp.color_parse_hex('#808080')

    # ---- GLM 工具实现 (运行于工作线程, GIMP 操作经 on_main 回主线程) ----

    def tool_get_canvas_info(self, cfg, api_key, **a):
        return json.dumps(self.on_main(self._canvas_info_dict),
                          ensure_ascii=False)

    def tool_generate_image(self, cfg, api_key, prompt, quality='high',
                            size=None, **a):
        payload = {'model': cfg['model'], 'prompt': prompt, 'n': 1,
                   'quality': quality or 'high', 'output_format': 'png'}
        if size and size != 'auto':
            payload['size'] = size
        resp = api_post_json(cfg, api_key, '/v1/images/generations', payload)
        blobs = extract_images(resp, cfg)

        def _ins():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            self.insert_layers(image, blobs, None)

        self.on_main(_ins, timeout=120)
        return json.dumps({'ok': True, 'inserted_layers': len(blobs),
                           'note': '图像已插入画布中央为新图层'},
                          ensure_ascii=False)

    def tool_inpaint_selection(self, cfg, api_key, prompt, quality='high', **a):
        def _prep():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            if Gimp.Selection.is_empty(image):
                raise RuntimeError('画布上没有选区')
            ref_bytes, sel = self.export_selection(image)
            if ref_bytes is None:
                raise RuntimeError('无法导出选区')
            return ref_bytes, sel, image

        ref_bytes, sel, image = self.on_main(_prep, timeout=120)
        resp = api_post_multipart(
            cfg, api_key, '/v1/images/edits',
            {'model': cfg['model'], 'prompt': prompt, 'n': '1',
             'quality': quality or 'high', 'output_format': 'png'},
            'image', 'reference.png', ref_bytes)
        blobs = extract_images(resp, cfg)

        def _ins():
            self.insert_layers(image, blobs, sel)

        self.on_main(_ins, timeout=120)
        return json.dumps({'ok': True, 'area': list(sel)},
                          ensure_ascii=False)

    def tool_ai_cutout(self, cfg, api_key, subject='画面主体',
                       quality='high', **a):
        png_bytes, image = self.on_main(self._export_active_png, timeout=120)
        cut_prompt = ('把画面中的%s完整抠出，背景全部去掉变成完全透明，'
                      '只保留%s本身，保持原样不变，输出透明背景图像'
                      % (subject, subject))
        fields = {'model': cfg['model'], 'prompt': cut_prompt, 'n': '1',
                  'quality': quality or 'high', 'output_format': 'png',
                  'background': 'transparent'}
        try:
            resp = api_post_multipart(cfg, api_key, '/v1/images/edits',
                                      fields, 'image', 'input.png', png_bytes)
        except Exception:
            fields.pop('background', None)
            resp = api_post_multipart(cfg, api_key, '/v1/images/edits',
                                      fields, 'image', 'input.png', png_bytes)
        blobs = extract_images(resp, cfg)

        def _ins():
            self.insert_layers(image, blobs, None)

        self.on_main(_ins, timeout=120)
        return json.dumps({'ok': True, 'subject': subject,
                           'note': '抠图结果已作为新图层插入画布'},
                          ensure_ascii=False)

    def tool_select_area(self, cfg, api_key, x, y, w, h, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            image.select_rectangle(Gimp.ChannelOps.REPLACE,
                                   int(x), int(y), int(w), int(h))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'selection': [x, y, w, h]})

    def tool_select_all(self, cfg, api_key, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            Gimp.Selection.all(image)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_select_none(self, cfg, api_key, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            Gimp.Selection.none(image)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_scale_image(self, cfg, api_key, width, height, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            image.scale(int(width), int(height))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'new_size': [width, height]})

    def tool_crop_image(self, cfg, api_key, x, y, w, h, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            image.crop(int(w), int(h), int(x), int(y))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'size': [w, h]})

    def tool_rotate_image(self, cfg, api_key, angle, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            name = {90: 'DEGREES90', 180: 'DEGREES180',
                    270: 'DEGREES270'}.get(int(angle), 'DEGREES90')
            rot = getattr(Gimp.RotationType, name, None)
            if rot is None:
                rot = {90: 0, 180: 1, 270: 2}.get(int(angle), 0)
            image.rotate(rot)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'rotated': angle})

    def tool_flip_image(self, cfg, api_key, direction, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            if str(direction).lower().startswith('h'):
                ori = Gimp.OrientationType.HORIZONTAL
            else:
                ori = Gimp.OrientationType.VERTICAL
            image.flip(ori)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'flipped': direction})

    def tool_flatten_image(self, cfg, api_key, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            image.flatten()
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def _active_drawable(self):
        def _get():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            ds = image.get_selected_drawables()
            if not ds:
                raise RuntimeError('没有选中图层')
            return ds[0]
        return self.on_main(_get)

    def tool_desaturate_image(self, cfg, api_key, **a):
        drawable = self._active_drawable()

        def _do():
            drawable.desaturate(Gimp.DesaturateMode.LUMA)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_invert_colors(self, cfg, api_key, **a):
        drawable = self._active_drawable()

        def _do():
            drawable.invert(False)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_fill_selection(self, cfg, api_key, color, **a):
        rgb = self._parse_color(color)

        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            Gimp.context_set_foreground(rgb)
            ds = image.get_selected_drawables()
            if not ds:
                raise RuntimeError('没有选中图层')
            ds[0].edit_fill(Gimp.FillType.FOREGROUND)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'filled': str(color)},
                          ensure_ascii=False)

    def tool_export_image(self, cfg, api_key, path, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            p = os.path.expanduser(str(path))
            Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, image,
                           Gio.File.new_for_path(p), None)
        self.on_main(_do)
        return json.dumps({'ok': True, 'path': str(path)},
                          ensure_ascii=False)

    # ---------- 选区进阶 ----------

    def _gegl_color_from_spec(self, spec, default='FF3B30'):
        hexv = re.sub(r'[^0-9a-fA-F]', '', str(spec or default)) or default
        if len(hexv) == 3:
            hexv = ''.join(c * 2 for c in hexv)
        try:
            c = Gimp.color_parse_hex('#' + hexv[:6])
            if c is not None:
                return c
        except Exception:
            pass
        return Gegl.Color.new('black')

    def tool_select_ellipse(self, cfg, api_key, x, y, w, h, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            image.select_ellipse(Gimp.ChannelOps.REPLACE,
                                 float(x), float(y), float(w), float(h))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'ellipse': [x, y, w, h]})

    def tool_select_by_color(self, cfg, api_key, x, y, threshold=15, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            ds = image.get_selected_drawables() or image.get_layers()
            if not ds:
                raise RuntimeError('画布上没有图层')
            try:
                Gimp.context_set_sample_threshold(
                    max(0.0, min(1.0, float(threshold) / 100.0 * 3.0)))
            except Exception:
                pass
            image.select_contiguous_color(Gimp.ChannelOps.REPLACE, ds[0],
                                          float(x), float(y))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'sample_point': [x, y]})

    def tool_selection_feather(self, cfg, api_key, radius=10, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            Gimp.Selection.feather(image, float(radius))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'feather': radius})

    def tool_selection_grow(self, cfg, api_key, steps=5, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            Gimp.Selection.grow(image, int(steps))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'grown': steps})

    def tool_selection_shrink(self, cfg, api_key, steps=5, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            Gimp.Selection.shrink(image, int(steps))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'shrunk': steps})

    def tool_selection_border(self, cfg, api_key, radius=5, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            Gimp.Selection.border(image, int(radius))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'border': radius})

    def tool_selection_invert(self, cfg, api_key, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            Gimp.Selection.invert(image)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_selection_move(self, cfg, api_key, offx, offy, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            Gimp.Selection.translate(image, int(offx), int(offy))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'moved': [offx, offy]})

    # ---------- 颜色调整 ----------

    def tool_adjust_brightness_contrast(self, cfg, api_key, brightness,
                                        contrast, **a):
        drawable = self._active_drawable()
        b = max(-0.5, min(0.5, float(brightness) / 200.0))
        c = max(-0.5, min(0.5, float(contrast) / 200.0))

        def _do():
            drawable.brightness_contrast(b, c)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_adjust_levels(self, cfg, api_key, black, white, gamma, **a):
        drawable = self._active_drawable()
        lo = max(0.0, min(1.0, float(black) / 255.0))
        hi = max(0.0, min(1.0, float(white) / 255.0))
        g = max(0.1, min(10.0, float(gamma)))

        def _do():
            drawable.levels(Gimp.HistogramChannel.VALUE, lo, hi, True,
                            g, 0.0, 1.0, True)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_auto_levels(self, cfg, api_key, **a):
        drawable = self._active_drawable()

        def _do():
            drawable.levels_stretch()
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_adjust_curves(self, cfg, api_key, points, **a):
        drawable = self._active_drawable()
        pts = []
        for p in (points or []):
            if isinstance(p, (list, tuple)) and len(p) >= 2:
                pts.extend([max(0.0, min(1.0, float(p[0]))),
                            max(0.0, min(1.0, float(p[1])))])
        if len(pts) < 4:
            return json.dumps({'error': 'points 至少需要 2 个坐标对'},
                              ensure_ascii=False)

        def _do():
            try:
                drawable.curves_spline(Gimp.HistogramChannel.VALUE, pts)
            except TypeError:
                drawable.curves_spline(Gimp.HistogramChannel.VALUE,
                                       len(pts), pts)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_adjust_hue_saturation(self, cfg, api_key, hue, saturation,
                                   lightness, **a):
        drawable = self._active_drawable()
        h = max(-180.0, min(180.0, float(hue)))
        s = max(-100.0, min(100.0, float(saturation)))
        l = max(-100.0, min(100.0, float(lightness)))

        def _do():
            drawable.hue_saturation(Gimp.HueRange.ALL, h, l, s, 0.0)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_adjust_color_balance(self, cfg, api_key, tone, cyan_red,
                                  magenta_green, yellow_blue, **a):
        drawable = self._active_drawable()
        mode = getattr(Gimp.TransferMode,
                       str(tone or 'midtones').upper(),
                       Gimp.TransferMode.MIDTONES)

        def _do():
            drawable.color_balance(mode, True,
                                   max(-100.0, min(100.0, float(cyan_red))),
                                   max(-100.0, min(100.0, float(magenta_green))),
                                   max(-100.0, min(100.0, float(yellow_blue))))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_adjust_threshold(self, cfg, api_key, low, high, **a):
        drawable = self._active_drawable()
        lo = max(0.0, min(1.0, float(low) / 255.0))
        hi = max(0.0, min(1.0, float(high) / 255.0))

        def _do():
            drawable.threshold(Gimp.HistogramChannel.VALUE, lo, hi)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_adjust_posterize(self, cfg, api_key, levels, **a):
        drawable = self._active_drawable()
        n = max(2, min(255, int(levels)))

        def _do():
            drawable.posterize(n)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_gegl_filter(self, cfg, api_key, operation, props=None, **a):
        drawable = self._active_drawable()
        op = str(operation or '').strip()
        if not op.startswith('gegl:'):
            op = 'gegl:' + op

        def _do():
            f = Gimp.DrawableFilter.new(drawable, op, '')
            config = f.get_config()
            applied, skipped = [], []
            for k, v in (props or {}).items():
                try:
                    config.set_property(str(k), v)
                    applied.append(str(k))
                except Exception:
                    skipped.append(str(k))
            drawable.merge_filter(f)
            Gimp.displays_flush()
            return applied, skipped
        applied, skipped = self.on_main(_do)
        return json.dumps({'ok': True, 'operation': op,
                           'applied_props': applied,
                           'skipped_props': skipped,
                           'note': '被跳过的属性通常是名称不对'},
                          ensure_ascii=False)

    # ---------- 图层与变换 ----------

    def tool_add_new_layer(self, cfg, api_key, name=None, width=None,
                           height=None, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            w = int(width or image.get_width())
            h = int(height or image.get_height())
            layer = Gimp.Layer.new(image, str(name or '新图层'), w, h,
                                   Gimp.ImageType.RGB_IMAGE, 100.0,
                                   Gimp.LayerMode.NORMAL)
            image.insert_layer(layer, None, 0)
            try:
                layer.add_alpha()
                layer.edit_fill(Gimp.FillType.TRANSPARENT)
            except Exception:
                pass
            Gimp.displays_flush()
            return layer.get_name()
        lname = self.on_main(_do)
        return json.dumps({'ok': True, 'layer': lname})

    def tool_duplicate_layer(self, cfg, api_key, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            ds = image.get_selected_drawables()
            if not ds:
                raise RuntimeError('没有选中图层')
            dup = Gimp.Layer.copy(ds[0])
            image.insert_layer(dup, None, 0)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_remove_layer(self, cfg, api_key, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            ds = image.get_selected_drawables()
            if not ds:
                raise RuntimeError('没有选中图层')
            image.remove_layer(ds[0])
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_rename_layer(self, cfg, api_key, name, **a):
        def _do():
            image = self._active_image()
            ds = image.get_selected_drawables() if image else []
            if not ds:
                raise RuntimeError('没有选中图层')
            ds[0].set_name(str(name))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'name': str(name)})

    def tool_set_layer_opacity(self, cfg, api_key, opacity, **a):
        def _do():
            image = self._active_image()
            ds = image.get_selected_drawables() if image else []
            if not ds:
                raise RuntimeError('没有选中图层')
            ds[0].set_opacity(max(0.0, min(100.0, float(opacity))))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'opacity': opacity})

    def tool_set_layer_mode(self, cfg, api_key, mode, **a):
        # GIMP 3.2.6 GI 枚举成员为短名（如 OVERLAY/HARDLIGHT/HSL_COLOR），
        # 已用 GIMP 自带 python hasattr 实测核对（2026-10-14）
        _CN_MODE = {
            '正常': 'normal', '普通': 'normal', '默认': 'normal',
            '叠加': 'overlay', '正片叠底': 'multiply', '滤色': 'screen',
            '柔光': 'softlight', '强光': 'hardlight', '变暗': 'darken_only',
            '变亮': 'lighten_only', '差值': 'difference', '排除': 'exclusion',
            '加深': 'burn', '颜色加深': 'burn', '变白': 'dodge',
            '减淡': 'dodge', '颜色减淡': 'dodge',
            '发光': 'addition', '减去': 'subtract', '划分': 'divide',
            '色相': 'hsv_hue', '饱和度': 'hsv_saturation', '颜色': 'hsl_color',
            '明度': 'luminance', '明度(hsv)': 'hsv_value', '亮度': 'lch_lightness',
            '溶解': 'dissolve', '线性加深': 'linear_burn', '线性光': 'linear_light',
            '鲜明光': 'vivid_light', '针状光': 'pin_light', '硬混': 'hard_mix',
            '穿透': 'pass_through', '颜色擦除': 'color_erase', '擦除': 'erase',
        }
        m = str(mode or 'normal').strip().lower()
        m = _CN_MODE.get(m, m)
        m = m.replace('-', '_').replace(' ', '_')
        lm = getattr(Gimp.LayerMode, m.upper(), None)
        if lm is None:
            lm = getattr(Gimp.LayerMode, 'LAYER_MODE_' + m.upper(), None)
        if lm is None:
            return json.dumps({'error': '未知混合模式: %s' % mode},
                              ensure_ascii=False)

        def _do():
            image = self._active_image()
            ds = image.get_selected_drawables() if image else []
            if not ds:
                raise RuntimeError('没有选中图层')
            ds[0].set_mode(lm)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'mode': m})

    def tool_reorder_layer(self, cfg, api_key, position, **a):
        def _do():
            image = self._active_image()
            ds = image.get_selected_drawables() if image else []
            if not ds:
                raise RuntimeError('没有选中图层')
            pos = int(position)
            if pos < 0:
                pos = max(0, len(image.get_layers()) - 1)
            image.reorder_item(ds[0], None, pos)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'position': position})

    def tool_merge_visible_layers(self, cfg, api_key, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            image.merge_visible_layers(Gimp.MergeType.CLIP_TO_IMAGE)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_resize_canvas(self, cfg, api_key, width, height, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            w, h = int(width), int(height)
            image.resize(w, h, (w - image.get_width()) // 2,
                         (h - image.get_height()) // 2)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'canvas': [width, height]})

    def tool_rotate_any(self, cfg, api_key, degrees, **a):
        drawable = self._active_drawable()
        rad = math.radians(float(degrees))

        def _do():
            try:
                Gimp.context_set_transform_resize(Gimp.TransformResize.ADJUST)
            except Exception:
                pass
            drawable.transform_rotate(rad, True, 0, 0)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'degrees': degrees})

    def tool_perspective_transform(self, cfg, api_key, x0, y0, x1, y1,
                                   x2, y2, x3, y3, **a):
        drawable = self._active_drawable()

        def _do():
            try:
                Gimp.context_set_transform_resize(Gimp.TransformResize.ADJUST)
            except Exception:
                pass
            drawable.transform_perspective(float(x0), float(y0), float(x1),
                                           float(y1), float(x2), float(y2),
                                           float(x3), float(y3))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_scale_layer(self, cfg, api_key, width, height, **a):
        def _do():
            image = self._active_image()
            ds = image.get_selected_drawables() if image else []
            if not ds:
                raise RuntimeError('没有选中图层')
            ds[0].scale(int(width), int(height), False)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'layer_size': [width, height]})

    # ---------- 文字与绘画辅助 ----------

    def tool_add_text_layer(self, cfg, api_key, text, font=None, size=None,
                            color=None, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            fsize = float(size or 60)
            fname = str(font or 'Sans-serif')
            try:
                layer = Gimp.TextLayer.new(image, str(text), fname, fsize,
                                           self._gegl_color_from_spec(
                                               color, 'FFFFFF'))
            except TypeError:
                layer = Gimp.TextLayer.new(image, str(text), fname, fsize,
                                           self._parse_color(color or 'FFFFFF'))
            image.insert_layer(layer, None, 0)
            lw, lh = layer.get_width(), layer.get_height()
            layer.set_offsets((image.get_width() - lw) // 2,
                              (image.get_height() - lh) // 2)
            Gimp.displays_flush()
            return [lw, lh]
        wh = self.on_main(_do)
        return json.dumps({'ok': True, 'text_size': wh}, ensure_ascii=False)

    def tool_list_fonts(self, cfg, api_key, **a):
        def _get():
            try:
                Gimp.fonts_refresh()
            except Exception:
                pass
            try:
                fonts = Gimp.fonts_get_list('')
            except TypeError:
                fonts = Gimp.fonts_get_list()
            return list(fonts or [])[:60]
        fonts = self.on_main(_get, timeout=60)
        return json.dumps({'ok': True, 'fonts': fonts}, ensure_ascii=False)

    def tool_draw_ellipse(self, cfg, api_key, x, y, w, h, color=None,
                          fill=True, line_width=4, **a):
        """本地几何绘制圆/椭圆: 实心/空心/渐变, 不走生图。"""
        grad = (fill == 'gradient'
                or str(a.get('gradient') or '').lower() in ('1', 'true'))
        rgb = self._parse_color(color or 'FF3B30')
        is_fill = fill in (True, 1, '1', 'true', 'True', 'yes', '实心')
        lw = max(1, int(line_width or 4))

        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            ds = image.get_selected_drawables()
            target = ds[0] if ds else (
                image.get_layers() or [None])[0]
            if target is None:
                raise RuntimeError('画布上没有图层')
            image.select_ellipse(Gimp.ChannelOps.REPLACE,
                                 float(x), float(y), float(w), float(h))
            Gimp.context_set_foreground(rgb)
            done = False
            if grad:
                try:
                    Gimp.context_set_background(self._parse_color('白'))
                    Gimp.context_set_gradient_fg_bg_rgb()
                    target.edit_gradient_fill(
                        Gimp.GradientType.LINEAR, 0.0, False, 3, 0.75,
                        True, float(x), float(y),
                        float(x), float(y + h))
                    done = True
                except Exception:
                    pass
            if not done:
                if is_fill:
                    target.edit_fill(Gimp.FillType.FOREGROUND)
                else:
                    try:
                        Gimp.context_set_line_width(lw)
                    except Exception:
                        pass
                    target.edit_stroke_selection()
            Gimp.Selection.none(image)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'ellipse': [x, y, w, h],
                           'fill': 'gradient' if grad else is_fill,
                           'color': str(color or 'FF3B30')},
                          ensure_ascii=False)

    def tool_draw_stroke(self, cfg, api_key, points, color=None, size=None,
                         **a):
        pts = []
        for p in (points or []):
            if isinstance(p, (list, tuple)) and len(p) >= 2:
                pts.extend([float(p[0]), float(p[1])])
        if len(pts) < 4:
            return json.dumps({'error': 'points 至少需要 2 个坐标点'},
                              ensure_ascii=False)
        rgb = self._parse_color(color or 'FF3B30')
        pen = max(1, int(size or 8))

        def _do():
            image = self._active_image()
            ds = image.get_selected_drawables() if image else []
            if not ds:
                raise RuntimeError('没有选中图层')
            try:
                Gimp.context_set_foreground(rgb)
            except Exception:
                pass
            try:
                Gimp.context_set_brush_size(pen)
            except Exception:
                pass
            try:
                Gimp.pencil(ds[0], pts)
            except TypeError:
                Gimp.pencil(ds[0], len(pts), pts)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_add_guide(self, cfg, api_key, orientation, position, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            if str(orientation).lower().startswith('h'):
                image.add_hguide(int(position))
            else:
                image.add_vguide(int(position))
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_duplicate_image(self, cfg, api_key, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            dup = image.duplicate()
            try:
                Gimp.Display.new(dup)
            except Exception:
                pass
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True})

    def tool_open_image_as_layer(self, cfg, api_key, path, **a):
        def _do():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            p = os.path.expanduser(str(path))
            if not os.path.isfile(p):
                raise RuntimeError('文件不存在: ' + p)
            layer = Gimp.file_load_layer(Gimp.RunMode.NONINTERACTIVE, image,
                                         Gio.File.new_for_path(p))
            image.insert_layer(layer, None, 0)
            lw, lh = layer.get_width(), layer.get_height()
            layer.set_offsets((image.get_width() - lw) // 2,
                              (image.get_height() - lh) // 2)
            Gimp.displays_flush()
        self.on_main(_do)
        return json.dumps({'ok': True, 'path': str(path)})

    # ---------- AI 生图扩展 ----------

    def tool_edit_whole_image(self, cfg, api_key, prompt, quality='high',
                              **a):
        png_bytes, image = self.on_main(self._export_active_png, timeout=120)
        fields = {'model': cfg['model'], 'prompt': prompt, 'n': '1',
                  'quality': quality or 'high', 'output_format': 'png'}
        resp = api_post_multipart(cfg, api_key, '/v1/images/edits', fields,
                                  'image', 'input.png', png_bytes)
        blobs = extract_images(resp, cfg)

        def _ins():
            self.insert_layers(image, blobs, None)
        self.on_main(_ins, timeout=120)
        return json.dumps({'ok': True,
                           'note': '整图编辑结果已作为新图层插入画布'},
                          ensure_ascii=False)

    def tool_expand_canvas(self, cfg, api_key, width, height, prompt=None,
                           quality='high', **a):
        def _prep():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            w, h = int(width), int(height)
            image.resize(w, h, (w - image.get_width()) // 2,
                         (h - image.get_height()) // 2)
            Gimp.displays_flush()
            return image
        image = self.on_main(_prep, timeout=120)
        png_bytes, image = self.on_main(self._export_active_png, timeout=120)
        p = prompt or '自然延伸'
        fields = {'model': cfg['model'],
                  'prompt': ('把画面向外自然扩展补全到整个画布, 与现有场景无缝衔接: '
                             + p),
                  'n': '1', 'quality': quality or 'high',
                  'output_format': 'png'}
        resp = api_post_multipart(cfg, api_key, '/v1/images/edits', fields,
                                  'image', 'input.png', png_bytes)
        blobs = extract_images(resp, cfg)

        def _ins():
            self.insert_layers(image, blobs, (0, 0, int(width), int(height)))
        self.on_main(_ins, timeout=120)
        return json.dumps({'ok': True, 'canvas': [width, height]},
                          ensure_ascii=False)

    def tool_compose_images(self, cfg, api_key, prompt, extra_image_path=None,
                            quality='high', **a):
        png_bytes, image = self.on_main(self._export_active_png, timeout=120)
        files = [('image', 'main.png', png_bytes)]
        used_extra = None
        if extra_image_path:
            p = os.path.expanduser(str(extra_image_path))
            if os.path.isfile(p):
                with open(p, 'rb') as f:
                    files.append(('image', os.path.basename(p), f.read()))
                used_extra = p
        fields = {'model': cfg['model'], 'prompt': prompt, 'n': '1',
                  'quality': quality or 'high', 'output_format': 'png'}
        resp = api_post_multipart_multi(cfg, api_key, '/v1/images/edits',
                                        fields, files)
        blobs = extract_images(resp, cfg)

        def _ins():
            self.insert_layers(image, blobs, None)
        self.on_main(_ins, timeout=120)
        return json.dumps({'ok': True, 'refs': len(files),
                           'extra_used': used_extra},
                          ensure_ascii=False)

    def tool_generate_variants(self, cfg, api_key, prompt, n, quality='high',
                               **a):
        n = max(2, min(4, int(n or 2)))
        blobs = []
        last_err = None
        for _ in range(n):
            try:
                resp = api_post_json(
                    cfg, api_key, '/v1/images/generations',
                    {'model': cfg['model'], 'prompt': prompt, 'n': 1,
                     'quality': quality or 'high', 'output_format': 'png'})
                blobs.extend(extract_images(resp, cfg))
            except Exception as e:
                last_err = str(e)
                break
        if not blobs:
            raise RuntimeError(last_err or '生成失败')

        def _ins():
            image = self._active_image()
            if image is None:
                raise RuntimeError('画布上没有打开的图像')
            self.insert_layers(image, blobs, None)
        self.on_main(_ins, timeout=180)
        return json.dumps({'ok': True, 'generated': len(blobs)},
                          ensure_ascii=False)

    def insert_layers(self, image, blobs, sel):
        """生成结果插入画布; 同时自动保存到本机「图片\66AI」文件夹。"""
        saved = []
        image.undo_group_start()
        try:
            for i, blob in enumerate(blobs):
                path = self._gen_save_path(i, blob)
                try:
                    with open(path, 'wb') as f:
                        f.write(blob)
                    saved.append(path)
                except Exception:
                    # 落盘失败不挡画布, 退回临时文件
                    tmpdir = tempfile.mkdtemp(prefix='freetour-ai-')
                    path = os.path.join(tmpdir,
                                        'r-%d-%s.png' % (i, uuid.uuid4().hex))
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
            Gimp.displays_flush()
        finally:
            image.undo_group_end()
        if saved:
            self.last_blobs = list(blobs)
            self.last_saved = saved
            self.add_save_row(saved)

    # ---- 生成图保存 / 下载 ----

    def _save_dir(self):
        """生成图自动保存目录: 图片\66AI (不存在则逐级兜底)。"""
        home = os.path.expanduser('~')
        for d in (os.path.join(home, 'Pictures', '66AI'),
                  os.path.join(home, 'Pictures'),
                  os.path.join(home, 'Desktop', '66AI')):
            try:
                os.makedirs(d, exist_ok=True)
                return d
            except Exception:
                continue
        return tempfile.gettempdir()

    def _gen_save_path(self, idx, blob):
        ext = '.jpg' if blob[:3] == b'\xff\xd8\xff' else '.png'
        ts = time.strftime('%Y%m%d-%H%M%S')
        tag = '' if idx == 0 else '-%d' % (idx + 1)
        name = '66ai-%s%s-%s%s' % (ts, tag, uuid.uuid4().hex[:4], ext)
        return os.path.join(self._save_dir(), name)

    def add_save_row(self, paths):
        """聊天里追加一条保存提示: 路径 + 打开文件夹 + 另存为按钮。"""
        try:
            box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=3)
            lbl = Gtk.Label(label='💾 已自动保存到本机：\n' + '\n'.join(paths))
            lbl.set_line_wrap(True)
            lbl.set_line_wrap_mode(Gtk.WrapMode.WORD_CHAR)
            lbl.set_max_width_chars(30)
            lbl.set_xalign(0)
            lbl.set_selectable(True)
            ctx = lbl.get_style_context()
            ctx.add_class('bubble')
            ctx.add_class('bubble-ai')
            box.pack_start(lbl, False, False, 0)
            row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
            b1 = Gtk.Button(label='📂 打开文件夹')
            b1.connect('clicked', self._open_saved_folder, list(paths))
            row.pack_start(b1, False, False, 0)
            b2 = Gtk.Button(label='⬇ 另存为…')
            b2.connect('clicked', self._save_as, list(self.last_blobs or []),
                       list(paths))
            row.pack_start(b2, False, False, 0)
            box.pack_start(row, False, False, 0)
            self.msgs.pack_start(box, False, False, 2)
            self.msgs.show_all()
            self.scroll_bottom()
        except Exception:
            pass

    def _open_saved_folder(self, btn, paths):
        try:
            os.startfile(os.path.dirname(paths[-1]))
        except Exception as e:
            self.add_ai('打开文件夹失败: %s\n路径: %s' % (e, paths[-1]))

    def _save_as(self, btn, blobs, paths):
        if not blobs:
            self.add_ai('还没有可保存的生成图。')
            return
        try:
            if len(blobs) == 1:
                dlg = Gtk.FileChooserDialog(
                    title='保存图片到…', parent=self.win,
                    action=Gtk.FileChooserAction.SAVE)
                dlg.add_button(Gtk.STOCK_CANCEL, Gtk.ResponseType.CANCEL)
                dlg.add_button(Gtk.STOCK_SAVE, Gtk.ResponseType.OK)
                dlg.set_do_overwrite_confirmation(True)
                try:
                    dlg.set_current_folder(self._save_dir())
                    dlg.set_current_name(os.path.basename(paths[0]))
                except Exception:
                    pass
                if dlg.run() == Gtk.ResponseType.OK:
                    p = dlg.get_filename()
                    with open(p, 'wb') as f:
                        f.write(blobs[0])
                    self.add_ai('已保存到: ' + p)
                dlg.destroy()
            else:
                dlg = Gtk.FileChooserDialog(
                    title='选择保存位置…', parent=self.win,
                    action=Gtk.FileChooserAction.SELECT_FOLDER)
                dlg.add_button(Gtk.STOCK_CANCEL, Gtk.ResponseType.CANCEL)
                dlg.add_button(Gtk.STOCK_OPEN, Gtk.ResponseType.OK)
                try:
                    dlg.set_current_folder(self._save_dir())
                except Exception:
                    pass
                if dlg.run() == Gtk.ResponseType.OK:
                    d = dlg.get_filename()
                    n = 0
                    for i, blob in enumerate(blobs):
                        ext = '.jpg' if blob[:3] == b'\xff\xd8\xff' else '.png'
                        base = os.path.splitext(os.path.basename(paths[0]))[0]
                        p = os.path.join(d, '%s-%d%s' % (base, i + 1, ext))
                        with open(p, 'wb') as f:
                            f.write(blob)
                        n += 1
                    self.add_ai('已保存 %d 张到: %s' % (n, d))
                dlg.destroy()
        except Exception as e:
            self.add_ai('保存失败: %s' % e)


def ball_icon_path():
    """悬浮球 PNG 路径 (与插件同目录); 不存在返回 None。"""
    try:
        p = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                         'ball-66ai.png')
    except Exception:
        return None
    return p if os.path.isfile(p) else None


class FloatingBall:
    """屏幕悬浮立体 AI 圆球: 拖动移动 / 单击展开对话 / 右键退出。"""

    def __init__(self, image):
        self.image = image
        self.chat = None
        self.drag_start = None
        self.moved = False

        self.win = Gtk.Window()
        self.win.set_decorated(False)
        self.win.set_keep_above(True)
        self.win.set_skip_taskbar_hint(True)
        self.win.set_resizable(False)
        self.win.set_type_hint(Gdk.WindowTypeHint.TOOLBAR)

        # 透明窗口: 球形+投影以外的区域完全透明
        screen = self.win.get_screen()
        visual = screen.get_rgba_visual()
        if visual is not None and screen.is_composited() and cairo is not None:
            self.win.set_visual(visual)
            self.win.set_app_paintable(True)
            self.win.connect('draw', self._on_draw)

        icon = ball_icon_path()
        if icon:
            img = Gtk.Image.new_from_file(icon)
            img.set_pixel_size(38)
            self.win.add(img)
            widget = self.win
        else:
            widget = Gtk.Button(label='AI')
            widget.get_style_context().add_class('ai-ball-btn')
            widget.set_size_request(64, 64)
            self.win.add(widget)

        widget.set_tooltip_text('66AI 助手\n拖动=移动  单击=对话  右键=退出')
        widget.add_events(Gdk.EventMask.BUTTON_PRESS_MASK
                          | Gdk.EventMask.BUTTON_RELEASE_MASK
                          | Gdk.EventMask.BUTTON1_MOTION_MASK)
        widget.connect('button-press-event', self.on_press)
        widget.connect('motion-notify-event', self.on_motion)
        widget.connect('button-release-event', self.on_release)

        self.win.show_all()
        try:
            scr = Gdk.Screen.get_default()
            self.win.move(max(0, scr.get_width() - 64),
                          max(0, scr.get_height() // 2 - 40))
        except Exception:
            pass

    def _on_draw(self, w, cr):
        cr.set_source_rgba(0.0, 0.0, 0.0, 0.0)
        cr.set_operator(cairo.Operator.SOURCE)
        cr.paint()
        return False

    def on_press(self, w, ev):
        if ev.button == 3:
            Gtk.main_quit()
            return True
        if ev.button == 1:
            wx, wy = self.win.get_position()
            self.drag_start = (ev.x_root, ev.y_root, wx, wy)
            self.moved = False
            return True
        return False

    def on_motion(self, w, ev):
        if self.drag_start is None:
            return False
        dx = ev.x_root - self.drag_start[0]
        dy = ev.y_root - self.drag_start[1]
        if abs(dx) + abs(dy) > 4:
            self.moved = True
        self.win.move(int(self.drag_start[2] + dx),
                      int(self.drag_start[3] + dy))
        return True

    def on_release(self, w, ev):
        if ev.button == 1 and self.drag_start is not None:
            was_moved = self.moved
            self.drag_start = None
            if not was_moved:
                self.toggle_chat()
            return True
        return False

    def toggle_chat(self):
        if self.chat is None:
            self.chat = ChatWindow(self)
        if self.chat.win.get_visible():
            self.chat.win.hide()
        else:
            bx, by = self.win.get_position()
            self.chat.win.move(max(40, bx - 430), max(60, by - 260))
            self.chat.win.show_all()
            self.chat.scroll_bottom()


def run_ball(procedure, run_mode, image, drawables, config, data):
    _ok, _msg = sub_check()
    if not _ok:
        return fail(procedure, _msg)
    try:
        GimpUi.init('freetour-ai')
        apply_chat_css()
        FloatingBall(image)
        Gtk.main()
        return procedure.new_return_values(Gimp.PDBStatusType.SUCCESS,
                                           GLib.Error())
    except Exception as e:
        Gimp.message('66AI 悬浮助手错误: ' + str(e))
        return procedure.new_return_values(Gimp.PDBStatusType.EXECUTION_ERROR,
                                           GLib.Error())


# --------------------------------------------------------------------------
# 插件注册
# --------------------------------------------------------------------------

class FreeTourAI(Gimp.PlugIn):
    def do_query_procedures(self):
        return ['freetour-ai-generate', 'freetour-ai-inpaint',
                'freetour-ai-panel', 'freetour-ai-ball']

    def do_create_procedure(self, name):
        Gegl.init(None)
        saved_key = load_conf()['api_key']

        if name == 'freetour-ai-generate':
            procedure = Gimp.ImageProcedure.new(
                self, name, Gimp.PDBProcType.PLUGIN, run_generate, None)
            procedure.set_documentation(
                'AI 文生图 (api2.66ai.biz)',
                '输入提示词, 调用 FreeTour AI 生成图像并作为新图层插入画布。',
                name)
            procedure.set_menu_label('AI 生成图像...')
            procedure.add_menu_path('<Image>/Filters/66AI')
            add_common_args(procedure, saved_key)
            procedure.add_string_argument(
                'prompt', '提示词 (Prompt)',
                '描述你想生成的画面, 中文/英文均可', '',
                GObject.ParamFlags.READWRITE)
            procedure.add_choice_argument(
                'quality', '价格 (quality)',
                '统一价 0.05 元/张, 交付 512x288 像素 (参数保留兼容)',
                quality_choice(), 'medium', GObject.ParamFlags.READWRITE)
            procedure.add_choice_argument(
                'size', '尺寸 (size)', '五档比例: 16:9/9:16/1:1/3:4/4:3, 统一交付 512x288 基准',
                size_choice(), '512x288', GObject.ParamFlags.READWRITE)
            procedure.add_choice_argument(
                'output-format', '输出格式', '返回图像的编码格式',
                format_choice(), 'png', GObject.ParamFlags.READWRITE)
            procedure.add_int_argument(
                'n', '数量', '一次生成几张 (1-4, 多张会堆叠为多个图层)',
                1, 4, 1, GObject.ParamFlags.READWRITE)
        elif name == 'freetour-ai-ball':
            procedure = Gimp.ImageProcedure.new(
                self, name, Gimp.PDBProcType.PLUGIN, run_ball, None)
            procedure.set_documentation(
                '66AI 对话助手 (悬浮球)',
                '屏幕悬浮 AI 圆球: 拖动移动, 单击打开聊天对话窗口, '
                '直接说话即可生成图像或局部重绘, 结果自动插入画布。',
                name)
            procedure.set_menu_label('AI 对话助手(悬浮球)...')
            procedure.add_menu_path('<Image>/Filters/66AI')
        elif name == 'freetour-ai-panel':
            procedure = Gimp.ImageProcedure.new(
                self, name, Gimp.PDBProcType.PLUGIN, run_panel, None)
            procedure.set_documentation(
                '66AI 浮动 AI 绘画面板',
                '常驻浮窗: 文生图 / 选区局部重绘, 生成结果直接插入画布。',
                name)
            procedure.set_menu_label('AI 浮动面板...')
            procedure.add_menu_path('<Image>/Filters/66AI')
        else:
            procedure = Gimp.ImageProcedure.new(
                self, name, Gimp.PDBProcType.PLUGIN, run_inpaint, None)
            procedure.set_documentation(
                'AI 局部重绘 / 图生图 (api2.66ai.biz)',
                '有选区时把选区内容发给 AI 重绘并贴回原位; '
                '无选区时以整图为参考做图生图。',
                name)
            procedure.set_menu_label('AI 局部重绘(选区)...')
            procedure.add_menu_path('<Image>/Filters/66AI')
            add_common_args(procedure, saved_key)
            procedure.add_string_argument(
                'prompt', '提示词 (Prompt)',
                '描述选区内要生成或修改成什么', '',
                GObject.ParamFlags.READWRITE)
            procedure.add_choice_argument(
                'quality', '价格 (quality)',
                '统一价 0.05 元/张, 交付 512x288 像素 (参数保留兼容)',
                quality_choice(), 'medium', GObject.ParamFlags.READWRITE)
            procedure.add_boolean_argument(
                'fit-selection', '贴回时适配选区大小',
                '把生成结果缩放回选区原始尺寸并贴回原位', True,
                GObject.ParamFlags.READWRITE)

        procedure.set_image_types('RGB*, GRAY*')
        procedure.set_sensitivity_mask(
            Gimp.ProcedureSensitivityMask.DRAWABLE |
            Gimp.ProcedureSensitivityMask.DRAWABLES)
        procedure.set_attribution('66AI', '66AI 图像工作室', '2026')
        return procedure


Gimp.main(FreeTourAI.__gtype__, sys.argv)
