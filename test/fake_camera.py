"""
A stand-in for a Bambu X1 camera: an RTSPS server (GStreamer) with Basic or
Digest auth, serving H.264 at /streaming/live/1.

usage: python3.12 test/fake_camera.py PORT basic|digest USER PASS CERT KEY [inband|sdp]
Needs python3-gi, gir1.2-gst-rtsp-server-1.0 and the GStreamer good/ugly plugins.
"""
import sys
import gi

gi.require_version('Gst', '1.0')
gi.require_version('GstRtsp', '1.0')
gi.require_version('GstRtspServer', '1.0')
from gi.repository import Gio, GLib, Gst, GstRtsp, GstRtspServer  # noqa: E402

port, method, user, password, cert, key = sys.argv[1:7]
params = sys.argv[7] if len(sys.argv) > 7 else 'inband'

Gst.init(None)
server = GstRtspServer.RTSPServer()
server.set_service(port)

auth = GstRtspServer.RTSPAuth()
auth.set_tls_certificate(Gio.TlsCertificate.new_from_files(cert, key))
token = GstRtspServer.RTSPToken()
token.set_string('media.factory.role', 'user')
if method == 'basic':
    auth.add_basic(GstRtspServer.RTSPAuth.make_basic(user, password), token)
    auth.set_supported_methods(GstRtsp.RTSPAuthMethod.BASIC)
else:
    auth.add_digest(user, password, token)
    auth.set_supported_methods(GstRtsp.RTSPAuthMethod.DIGEST)
server.set_auth(auth)

interval = -1 if params == 'inband' else 0
factory = GstRtspServer.RTSPMediaFactory()
factory.set_launch(
    '( videotestsrc is-live=true pattern=ball ! video/x-raw,width=1280,height=720,framerate=15/1 '
    '! x264enc tune=zerolatency speed-preset=ultrafast key-int-max=15 bitrate=1500 '
    f'! video/x-h264,profile=main ! rtph264pay name=pay0 pt=96 config-interval={interval} )'
)
factory.set_shared(True)
factory.add_role_from_structure(
    Gst.Structure.new_from_string(
        'user, media.factory.access=(boolean)true, media.factory.construct=(boolean)true'
    )
)
server.get_mount_points().add_factory('/streaming/live/1', factory)
server.attach(None)
print('READY', flush=True)
GLib.MainLoop().run()
