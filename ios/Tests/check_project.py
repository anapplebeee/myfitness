"""Read-only native wiring checks. Run after npm run ios:sync; not an Xcode build."""
import json
import plistlib
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

if not __debug__:
    raise SystemExit("Use a Python interpreter with assertions enabled.")

root = Path(__file__).resolve().parents[2]
ios = root / "ios/App"
project = ios / "App.xcodeproj"
pbx = project / "project.pbxproj"
if sys.platform == "darwin":
    graph = json.loads(subprocess.check_output(["plutil", "-convert", "json", "-o", "-", str(pbx)]))
else:
    from openstep_parser import OpenStepDecoder
    graph = OpenStepDecoder.ParseFromString(pbx.read_text())

objects = graph["objects"]
meta = objects[graph["rootObject"]]
ids = {objects[key]["name"]: key for key in meta["targets"]}
assert set(ids) == {"App", "WorkoutWidget"}, ids
paths = {}


def inspect_group(key, base):
    obj = objects[key]
    if obj.get("sourceTree") in {"BUILT_PRODUCTS_DIR", "SDKROOT"}:
        return
    if obj.get("sourceTree") == "SOURCE_ROOT":
        base = ios
    path = base / obj.get("path", "")
    if obj["isa"] in {"PBXGroup", "PBXVariantGroup"}:
        for child in obj["children"]:
            inspect_group(child, path)
    else:
        assert path.exists(), path
        assert key not in paths, key
        paths[key] = path


def file_refs(phase):
    return [objects[k]["fileRef"] for k in phase["files"] if "fileRef" in objects[k]]


inspect_group(meta["mainGroup"], ios)
config = json.loads((ios / "App/capacitor.config.json").read_text())
lock = json.loads((root / "package-lock.json").read_text())["packages"]
versions = {lock["node_modules/@capacitor/" + k]["version"] for k in ("core", "ios", "cli")}
assert len(versions) == 1, versions
spm = (ios / "CapApp-SPM/Package.swift").read_text()
assert 'exact: "' + versions.pop() + '"' in spm
assert "CapacitorApp" in spm and "CapacitorLocalNotifications" in spm
assert {"AppPlugin", "LocalNotificationsPlugin"} <= set(config["packageClassList"])
shared = {"Shared/WorkoutAttributes.swift", "Shared/WorkoutSurface.swift"}
sources = {
    "App": shared | {"App/AppDelegate.swift", "App/SceneDelegate.swift", "App/WorkoutSurfacePlugin.swift"},
    "WorkoutWidget": shared | {"WorkoutWidget/WorkoutWidget.swift", "WorkoutWidget/WorkoutLiveActivity.swift"},
}
bundle = config["appId"]
app_group = "group." + bundle + ".workout"
assert '"' + app_group + '"' in (ios / "Shared/WorkoutSurface.swift").read_text()
build_versions = set()
for name, key in ids.items():
    obj = objects[key]
    phases = {objects[k]["isa"]: objects[k] for k in obj["buildPhases"]}
    actual = {paths[f].relative_to(ios).as_posix() for f in file_refs(phases["PBXSourcesBuildPhase"])}
    assert sources[name] <= actual, (name, actual)
    assert not (actual & (set.union(*sources.values()) - sources[name])), actual
    frameworks = {objects[f]["path"].split("/")[-1] for f in file_refs(phases["PBXFrameworksBuildPhase"])}
    assert {"ActivityKit.framework", "WidgetKit.framework"} <= frameworks
    configs = [objects[k] for k in objects[obj["buildConfigurationList"]]["buildConfigurations"]]
    assert {c["name"] for c in configs} == {"Debug", "Release"}
    for c in configs:
        settings = c["buildSettings"]
        assert settings["IPHONEOS_DEPLOYMENT_TARGET"] == "16.2"
        assert settings["PRODUCT_BUNDLE_IDENTIFIER"] == (bundle if name == "App" else bundle + ".WorkoutWidget")
        entitlements = plistlib.loads((ios / settings["CODE_SIGN_ENTITLEMENTS"]).read_bytes())
        assert entitlements["com.apple.security.application-groups"] == [app_group]
        info = plistlib.loads((ios / settings["INFOPLIST_FILE"]).read_bytes())
        build_versions.add((settings["MARKETING_VERSION"], settings["CURRENT_PROJECT_VERSION"]))
        if name == "App":
            assert info["NSSupportsLiveActivities"] is True
            assert any(objects[d]["target"] == ids["WorkoutWidget"] for d in obj["dependencies"])
            copy = phases["PBXCopyFilesBuildPhase"]
            assert str(copy["dstSubfolderSpec"]) == "13"
            assert file_refs(copy) == [objects[ids["WorkoutWidget"]]["productReference"]]
        else:
            assert settings["APPLICATION_EXTENSION_API_ONLY"] == "YES" and settings["SKIP_INSTALL"] == "YES"
            assert info["NSExtension"]["NSExtensionPointIdentifier"] == "com.apple.widgetkit-extension"
            assert objects[obj["productReference"]]["path"] == "WorkoutWidget.appex"
    scheme = ET.parse(project / f"xcshareddata/xcschemes/{name}.xcscheme")
    assert scheme.find(".//BuildActionEntry/BuildableReference").get("BlueprintIdentifier") == key
assert len(build_versions) == 1, build_versions
main = ET.parse(ios / "App/Base.lproj/Main.storyboard")
assert main.find(".//viewController").get("customClass") == "WorkoutBridgeViewController"
ET.parse(ios / "App/Base.lproj/LaunchScreen.storyboard")
assert "WorkoutBridgeViewController()" in (ios / "App/SceneDelegate.swift").read_text()
plugin = (ios / "App/WorkoutSurfacePlugin.swift").read_text()
assert "registerPluginInstance(WorkoutSurfacePlugin())" in plugin and 'jsName = "WorkoutSurface"' in plugin
assert (ios / "App/public/index.html").is_file()
if "--require-web" in sys.argv:
    assert any("WorkoutSurface" in f.read_text() for f in (ios / "App/public/assets").glob("*.js")), \
        "The embedded web application lacks the WorkoutSurface bridge. Integrate the web changes before release."
print("Native graph OK: 2 targets, 2 shared schemes, 4 build configurations, extension dependency/embed and App Groups")
