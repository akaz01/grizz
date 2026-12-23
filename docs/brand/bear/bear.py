import bpy, sys, math, json
from mathutils import Vector
A=json.loads(sys.argv[sys.argv.index('--')+1])
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
def srgb(h):
    c=[int(h[i:i+2],16)/255 for i in (1,3,5)]
    return [x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4 for x in c]+[1]
def mat(name,col,rough=.6,sss=0,coat=0,sheen=0):
    m=bpy.data.materials.new(name); m.use_nodes=True
    b=next(n for n in m.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value=srgb(col); b.inputs['Roughness'].default_value=rough
    b.inputs['Subsurface Weight'].default_value=sss; b.inputs['Subsurface Scale'].default_value=.12
    b.inputs['Coat Weight'].default_value=coat; b.inputs['Sheen Weight'].default_value=sheen
    return m
FUR=mat('fur','#f3efe9',.62,.25,0,.25); PALE=mat('pale','#ffffff',.6,.1); INNER=mat('inner','#c9bdb8',.7,.1)
INK=mat('ink','#17181d',.18,0,.6); LINE=mat('line','#23242b',.5); SCARF=mat('scarf','#8468ff',.7,0,0,.4); SHINE=mat('shine','#ffffff',.2); BLUSH=mat('blush','#ffb3ad',.8,.1)
def ball(p,r,m=None,rot=(0,0,0)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48,ring_count=32,location=p,rotation=rot); o=bpy.context.object
    o.scale=r if hasattr(r,'__len__') else (r,)*3; bpy.ops.object.transform_apply(location=False,rotation=True,scale=True)
    bpy.ops.object.shade_smooth()
    if m:o.data.materials.append(m)
    return o
def tube(pts,r,m,taper=None):
    cu=bpy.data.curves.new('t','CURVE'); cu.dimensions='3D'; cu.bevel_depth=r; cu.bevel_resolution=8; cu.use_fill_caps=True; cu.resolution_u=16
    s=cu.splines.new('BEZIER'); s.bezier_points.add(len(pts)-1)
    for b,p in zip(s.bezier_points,pts): b.co=p; b.handle_left_type=b.handle_right_type='AUTO'
    o=bpy.data.objects.new('t',cu); sc.collection.objects.link(o); cu.materials.append(m)
    for p in (pts[0],pts[-1]): ball(p,r,m)
    return o
def limb(a,b,c,r1,r2):
    out=[]
    for i in range(13):
        t=i/12; p=Vector(a)*(1-t)**2+Vector(b)*2*t*(1-t)+Vector(c)*t*t; out.append(ball(p,r1+(r2-r1)*t))
    return out
def melt(objs,m,vox,it):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:o.select_set(True)
    bpy.context.view_layer.objects.active=objs[0]; bpy.ops.object.join(); o=bpy.context.object
    r=o.modifiers.new('r','REMESH'); r.mode='VOXEL'; r.voxel_size=vox; r.use_smooth_shade=True
    s=o.modifiers.new('s','SMOOTH'); s.factor=.5; s.iterations=it
    o.data.materials.clear(); o.data.materials.append(m); return o
lv=A.get('lv',1); q=A.get('ram',.4); f=A.get('f',0)
s=math.sin(f/8*2*math.pi)
fat=q
# 몸
W=.58+.38*fat; D=.54+.34*fat
parts=[ball((0,.05,.56),(W,D,.60)), ball((0,.05,.95),(.46,.42,.35))]
for d in (-1,1):
    lx=.40+.18*fat; ly=-.50-.27*fat
    parts+=limb((d*.36,-.1,.27),(d*(lx+.04),-.35,.24),(d*lx,ly,.24),.26,.235)
    sh=(d*.40,-.02,1.0)
    if lv==3: el,ha=(d*(1.12),-.12,1.0),(d*(1.16+(f%2)*.08),-.14,1.62+(f%2)*-.10)
    elif lv==2:
        up=(d*s+1)/2; el=(d*(.92+.16*up),-.16,.80+.12*up); ha=(d*(W+.10+.36*up),-.34+.14*up,.50+.95*up)
    else: el,ha=(d*(W+.16),-.18,.80),(d*(W+.0),-.46,.52)
    parts+=limb(sh,el,ha,.19,.185)
melt(parts,FUR,.035,14)
for d in (-1,1):
    lx=.40+.18*fat; ly=-.50-.27*fat
    ball((d*lx,ly-.185,.25),(.125,.06,.12),INNER)
    for a in (-38,0,38): ball((d*lx+math.sin(math.radians(a))*.155,ly-.165,.25+math.cos(math.radians(a))*.155),(.042,.04,.042),INNER)
# 머리
HC=Vector((0,-.06,1.72)); HR=Vector((.96,.82,.78))
head=[ball(HC,HR), ball((0,-.12,1.52),(.86,.74,.56))]
H=[]
for d in (-1,1): head.append(ball((d*.66,.02,2.33),(.27,.17,.27)))
H.append(melt(head,FUR,.035,16))
def face(x,z): # 얼굴 앞면의 y
    a=1-(x/HR.x)**2-((z-HC.z)/HR.z)**2; b=1-(x/.86)**2-((z-1.52)/.56)**2
    return min(HC.y-HR.y*math.sqrt(max(a,0)), -.12-.74*math.sqrt(max(b,0)))
for d in (-1,1): H.append(ball((d*.66,-.115,2.33),(.155,.05,.155),INNER))
H.append(ball((0,-.80,1.46),(.335,.24,.25),PALE))
H.append(ball((0,-1.035,1.565),(.15,.085,.10),INK)); H.append(ball((-.045,-1.112,1.605),(.038,.012,.02),SHINE))
before=set(bpy.data.objects)
if lv==3: ball((0,-1.02,1.385),(.062,.04,.07),LINE)
else:
    tube([(-.115,-1.012,1.425),(-.06,-1.04,1.385),(0,-1.045,1.425)],.021,LINE); tube([(.115,-1.012,1.425),(.06,-1.04,1.385),(0,-1.045,1.425)],.021,LINE); tube([(0,-1.045,1.425),(0,-1.05,1.50)],.021,LINE)
ez=1.74; ex=.42
for d in (-1,1):
    x=d*ex
    P=lambda dx,dz:(x+dx,face(x+dx,ez+dz)-.012,ez+dz)
    if lv==0 or A.get('blink'): tube([P(.14*math.cos(math.radians(a)),.035-.10*math.sin(math.radians(a))) for a in range(0,181,20)],.034,LINE)
    elif lv==3: tube([P(d*.11,.095),P(0,.045),P(-d*.10,0)],.036,LINE); tube([P(d*.11,-.095),P(0,-.045),P(-d*.10,0)],.036,LINE)
    else:
        ball((x,face(x,ez)+.015,ez),(.122,.06,.146),INK); ball((x-.04,face(x,ez)-.046,ez+.055),(.036,.014,.042),SHINE)
for d in (-1,1):
    x=d*.62; b=ball((x,face(x,1.50)+.052,1.50),(.13,.07,.08),BLUSH,(0,0,math.radians(d*38)))
H+=[o for o in bpy.data.objects if o not in before]
piv=bpy.data.objects.new('piv',None); sc.collection.objects.link(piv); piv.location=(0,0,1.15)
bpy.context.view_layer.update()
for o in H: o.parent=piv; o.matrix_parent_inverse=piv.matrix_world.inverted()
piv.rotation_euler=(math.radians([7,0,0,-4][lv]),math.radians(6*s if lv==2 else 0),math.radians(0)); piv.location.z+=[-.05,0,0,(.03 if f%2 else 0)][lv]; piv.location.x+=(.02 if f%2 else -.02) if lv==3 else 0
# 목도리
if A.get('scarf',1):
    bpy.ops.mesh.primitive_torus_add(location=(0,-.03,1.13),major_radius=.50,minor_radius=.125,major_segments=64,minor_segments=24); o=bpy.context.object; o.scale=(1.04,1,.95); o.rotation_euler=(math.radians(6),0,0); o.data.materials.append(SCARF); bpy.ops.object.shade_smooth()
    t=ball((.27,-.60,.88),(.13,.075,.27),SCARF,(math.radians(-8),math.radians(-14),0)); ball((.24,-.60,1.10),(.12,.10,.11),SCARF)
# 조명
w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True
bg=next(n for n in w.node_tree.nodes if n.type=='BACKGROUND'); bg.inputs[0].default_value=(.75,.8,1,1); bg.inputs[1].default_value=.36
def light(p,e,size,c=(1,1,1)):
    l=bpy.data.lights.new('l','AREA'); l.energy=e; l.size=size; l.color=c; o=bpy.data.objects.new('l',l); sc.collection.objects.link(o); o.location=p; o.rotation_euler=(Vector((0,0,1.2))-Vector(p)).to_track_quat('-Z','Y').to_euler()
light((-3.4,-3.6,5),285,2.4,(1,.97,.93)); light((4,-3,2.2),38,3,(.88,.9,1)); light((2.8,3.2,3.6),260,2,(.78,.76,1))
cam=bpy.data.cameras.new('c'); co=bpy.data.objects.new('c',cam); sc.collection.objects.link(co); sc.camera=co
cam.type='ORTHO'; cam.ortho_scale=A.get('zoom',4.0); T=Vector((0,0,A.get('cz',1.27))); az=math.radians(A.get('az',-14)); el=math.radians(9)
co.location=T+Vector((math.sin(az)*math.cos(el),-math.cos(az)*math.cos(el),math.sin(el)))*10; co.rotation_euler=(T-co.location).to_track_quat('-Z','Y').to_euler()
r=sc.render; r.engine='CYCLES'; sc.cycles.samples=A.get('spp',28); sc.cycles.use_denoising=True; r.film_transparent=True
r.resolution_x=A.get('w',560); r.resolution_y=A.get('h',400); r.resolution_percentage=100; r.image_settings.file_format='PNG'; r.image_settings.color_mode='RGBA'
sc.view_settings.view_transform='Standard'; r.threads_mode='FIXED'; r.threads=A.get('th',4)
r.filepath=A['out']; bpy.ops.render.render(write_still=True)
