fn main() {
    println!("cargo:rerun-if-changed=../assets/venclave.ico");
    winresource::WindowsResource::new().set_icon("../assets/venclave.ico").compile().expect("the icon");
}
